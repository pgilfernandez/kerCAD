import type { SketchFeature } from "@/types/parametric";
import type { SketchProfile } from "@/types/workplane";
import { generatedPathPoints } from "@/lib/parametricPaths";

export type SvgPoint = { x: number; z: number };
export const svgNumber = (value: number) => String(Math.abs(value) < 1e-9 ? 0 : Number(value.toFixed(6)));
export const svgPoint = (point: SvgPoint) => `${svgNumber(point.x)} ${svgNumber(-point.z)}`;

export type SvgFillLayer = { paths: string[]; color: string };

export function svgFromPaths(paths: string[], bounds: SvgPoint[], title: string, color = "#000000") {
  return svgFromLayers([{ paths, color }], bounds, title);
}

/** Geometry stays in millimeters; the SVG y axis is opposite the sketch y axis. */
export function svgFromLayers(layers: SvgFillLayer[], bounds: SvgPoint[], title: string) {
  const paths = layers.flatMap((layer) => layer.paths);
  if (!paths.length || !bounds.length || bounds.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.z))) throw new Error("Empty or invalid SVG geometry");
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of bounds) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, -p.z); maxY = Math.max(maxY, -p.z); }
  // Open horizontal/vertical sketches also need a nonzero viewBox.
  if (maxX - minX < .1) { minX -= .05; maxX += .05; }
  if (maxY - minY < .1) { minY -= .05; maxY += .05; }
  const width = svgNumber(maxX - minX), height = svgNumber(maxY - minY);
  const escaped = title.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
  // A compound path preserves holes regardless of contour orientation. Keep
  // faces separate so overlapping faces never cancel each other's fill.
  const body = layers.filter((layer) => layer.paths.length).map((layer) => {
    const color = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(layer.color) ? layer.color : "#000000";
    return `<path fill="${color}" stroke="none" fill-rule="evenodd" d="${layer.paths.join(" ")}"/>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="${svgNumber(minX)} ${svgNumber(minY)} ${width} ${height}">\n<title>${escaped}</title>\n${body}\n</svg>`;
}

export type SvgContourEdge = {
  start: string; end: string; startPoint: SvgPoint; endPoint: SvgPoint;
  command: (reversed: boolean) => string;
};

/** Join connected edges in traversal order; only genuine loops receive Z. */
export function svgContourPaths(edges: SvgContourEdge[]) {
  const unused = new Set(edges), paths: string[] = [];
  const degree = new Map<string, number>(), adjacent = new Map<string, SvgContourEdge[]>();
  for (const edge of edges) for (const id of [edge.start, edge.end]) {
    degree.set(id, (degree.get(id) ?? 0) + 1);
    const list = adjacent.get(id) ?? []; list.push(edge); adjacent.set(id, list);
  }
  const starts = edges.filter((edge) => degree.get(edge.start) === 1 || degree.get(edge.end) === 1).reverse();
  while (unused.size) {
    while (starts.length && !unused.has(starts.at(-1)!)) starts.pop();
    const first = starts.pop() ?? unused.values().next().value!;
    const reverse = degree.get(first.start) !== 1 && degree.get(first.end) === 1;
    const start = reverse ? first.end : first.start;
    let current = start, path = `M ${svgPoint(reverse ? first.endPoint : first.startPoint)}`;
    while (true) {
      const edge = adjacent.get(current)?.find((candidate) => unused.has(candidate));
      if (!edge) break;
      unused.delete(edge);
      const reversed = edge.start !== current;
      path += " " + edge.command(reversed);
      current = reversed ? edge.start : edge.end;
      if (current === start) { path += " Z"; break; }
    }
    paths.push(path);
  }
  return paths;
}

export function sketchProfileSvg(profile: SketchProfile, title: string, color = "#000000") {
  const points = new Map(profile.points.map((p) => [p.id, p]));
  const bounds: SvgPoint[] = [];
  const edges = profile.segments.filter((s) => !s.construction).map((segment): SvgContourEdge => {
    const from = points.get(segment.startId), to = points.get(segment.endId);
    if (!from || !to) throw new Error("Incomplete SVG sketch references");
    bounds.push(from, to);
    return { start: from.id, end: to.id, startPoint: from, endPoint: to, command: (reversed) => {
      const a = reversed ? to : from, b = reversed ? from : to;
      if (segment.kind === "arc" && segment.center) {
        const c = segment.center, radius = Math.hypot(a.x - c.x, a.z - c.z);
        const start = Math.atan2(a.z - c.z, a.x - c.x), end = Math.atan2(b.z - c.z, b.x - c.x);
        const positive = reversed ? segment.clockwise === false : segment.clockwise !== false;
        let sweep = end - start;
        if (positive) while (sweep <= 0) sweep += Math.PI * 2;
        else while (sweep >= 0) sweep -= Math.PI * 2;
        for (let i = 0; i <= 64; i++) { const angle = start + sweep * i / 64; bounds.push({ x: c.x + radius * Math.cos(angle), z: c.z + radius * Math.sin(angle) }); }
        return `A ${svgNumber(radius)} ${svgNumber(radius)} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${positive ? 0 : 1} ${svgPoint(b)}`;
      }
      const h1 = reversed ? a.handleIn : a.handleOut, h2 = reversed ? b.handleOut : b.handleIn;
      if (segment.kind !== "line" && h1 && h2) {
        bounds.push(h1, h2);
        return `C ${svgPoint(h1)} ${svgPoint(h2)} ${svgPoint(b)}`;
      }
      return `L ${svgPoint(b)}`;
    } };
  });
  const paths = svgContourPaths(edges);
  for (const c of (profile.circles ?? []).filter((c) => !c.construction && c.radius > 0)) {
    bounds.push({ x: c.x - c.radius, z: c.z - c.radius }, { x: c.x + c.radius, z: c.z + c.radius });
    const r = svgNumber(c.radius);
    paths.push(`M ${svgPoint({ x: c.x - c.radius, z: c.z })} A ${r} ${r} 0 1 0 ${svgPoint({ x: c.x + c.radius, z: c.z })} A ${r} ${r} 0 1 0 ${svgPoint({ x: c.x - c.radius, z: c.z })} Z`);
  }
  return svgFromPaths(paths, bounds, title, color);
}

export function sketchFeatureSvg(sketch: SketchFeature, color = "#000000") {
  if (sketch.generatedPath) {
    if (sketch.generatedPath.kind === "helix") throw new Error("SVG requires a planar sketch");
    const points = generatedPathPoints(sketch.generatedPath).map((p) => ({ x: p.x, z: p.y }));
    return svgFromPaths([points.map((p, i) => `${i ? "L" : "M"} ${svgPoint(p)}`).join(" ")], points, sketch.name, color);
  }
  if (sketch.profile.shape === "drawn") return sketchProfileSvg(sketch.profile.geometry, sketch.name, color);
  const profile = sketch.profile;
  if (profile.shape === "rectangle") {
    const x = profile.width / 2, z = profile.depth / 2;
    const points = [{ x: -x, z: -z }, { x, z: -z }, { x, z }, { x: -x, z }];
    return svgFromPaths([points.map((p, i) => `${i ? "L" : "M"} ${svgPoint(p)}`).join(" ") + " Z"], points, sketch.name, color);
  }
  const rx = profile.diameter / 2, ry = profile.elliptical ? profile.radius2 ?? rx : rx;
  return svgFromPaths([`M ${svgNumber(-rx)} 0 A ${svgNumber(rx)} ${svgNumber(ry)} 0 1 0 ${svgNumber(rx)} 0 A ${svgNumber(rx)} ${svgNumber(ry)} 0 1 0 ${svgNumber(-rx)} 0 Z`], [{ x: -rx, z: -ry }, { x: rx, z: ry }], sketch.name, color);
}

/** Fit smooth cubic spans to native CAD curves, independent of display tessellation. */
export function svgCurvePath(pointAt: (t: number) => SvgPoint, tolerance = .002) {
  const bounds: SvgPoint[] = [];
  const span = (start: number, end: number, depth: number): string => {
    const a = pointAt(start), b = pointAt(end), p = pointAt(start + (end - start) / 3), q = pointAt(start + (end - start) * 2 / 3);
    const control = (key: "x" | "z") => {
      const u = 27 * p[key] - 8 * a[key] - b[key], v = 27 * q[key] - a[key] - 8 * b[key];
      return [(2 * u - v) / 18, (2 * v - u) / 18];
    };
    const [x1, x2] = control("x"), [z1, z2] = control("z");
    const c1 = { x: x1, z: z1 }, c2 = { x: x2, z: z2 };
    const error = Math.max(...[.125, .25, .5, .75, .875].map((t) => {
      const actual = pointAt(start + (end - start) * t), u = 1 - t;
      const evalAt = (k: "x" | "z") => u ** 3 * a[k] + 3 * u ** 2 * t * c1[k] + 3 * u * t ** 2 * c2[k] + t ** 3 * b[k];
      return Math.hypot(actual.x - evalAt("x"), actual.z - evalAt("z"));
    }));
    if (error > tolerance && depth < 16) { const mid = (start + end) / 2; return span(start, mid, depth + 1) + " " + span(mid, end, depth + 1); }
    bounds.push(a, c1, c2, b);
    return `C ${svgPoint(c1)} ${svgPoint(c2)} ${svgPoint(b)}`;
  };
  // Start with quarter spans so closed/periodic curves cannot collapse to a point.
  return { path: `M ${svgPoint(pointAt(0))} ` + [0, 1, 2, 3].map((i) => span(i / 4, (i + 1) / 4, 0)).join(" "), bounds };
}
