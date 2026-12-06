import type { SketchFeature } from "@/types/parametric";
import type { SketchProfile } from "@/types/workplane";
import { generatedPathPoints } from "@/lib/parametricPaths";

export type SvgPoint = { x: number; z: number };
export const svgNumber = (value: number) => String(Math.abs(value) < 1e-9 ? 0 : Number(value.toFixed(6)));
export const svgPoint = (point: SvgPoint) => `${svgNumber(point.x)} ${svgNumber(-point.z)}`;

/** Geometry stays in millimeters; the SVG y axis is opposite the sketch y axis. */
export function svgFromPaths(paths: string[], bounds: SvgPoint[], title: string) {
  if (!paths.length || !bounds.length || bounds.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.z))) throw new Error("Empty or invalid SVG geometry");
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of bounds) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, -p.z); maxY = Math.max(maxY, -p.z); }
  // Open horizontal/vertical sketches also need a nonzero viewBox.
  if (maxX - minX < .1) { minX -= .05; maxX += .05; }
  if (maxY - minY < .1) { minY -= .05; maxY += .05; }
  const width = svgNumber(maxX - minX), height = svgNumber(maxY - minY);
  const escaped = title.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="${svgNumber(minX)} ${svgNumber(minY)} ${width} ${height}">\n<title>${escaped}</title>\n<g fill="none" stroke="black" stroke-width="0.1" stroke-linecap="round" stroke-linejoin="round">\n${paths.map((d) => `<path d="${d}"/>`).join("\n")}\n</g>\n</svg>`;
}

export function sketchProfileSvg(profile: SketchProfile, title: string) {
  const points = new Map(profile.points.map((p) => [p.id, p]));
  const bounds: SvgPoint[] = [], paths: string[] = [];
  for (const segment of profile.segments.filter((s) => !s.construction)) {
    const a = points.get(segment.startId), b = points.get(segment.endId);
    if (!a || !b) throw new Error("Incomplete SVG sketch references");
    bounds.push(a, b);
    let d = `M ${svgPoint(a)} `;
    if (segment.kind === "arc" && segment.center) {
      const c = segment.center, radius = Math.hypot(a.x - c.x, a.z - c.z);
      const start = Math.atan2(a.z - c.z, a.x - c.x), end = Math.atan2(b.z - c.z, b.x - c.x);
      const positive = segment.clockwise !== false;
      let sweep = end - start;
      if (positive) while (sweep <= 0) sweep += Math.PI * 2;
      else while (sweep >= 0) sweep -= Math.PI * 2;
      for (let i = 0; i <= 64; i++) { const angle = start + sweep * i / 64; bounds.push({ x: c.x + radius * Math.cos(angle), z: c.z + radius * Math.sin(angle) }); }
      d += `A ${svgNumber(radius)} ${svgNumber(radius)} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${positive ? 0 : 1} ${svgPoint(b)}`;
    } else if (segment.kind !== "line" && a.handleOut && b.handleIn) {
      bounds.push(a.handleOut, b.handleIn);
      d += `C ${svgPoint(a.handleOut)} ${svgPoint(b.handleIn)} ${svgPoint(b)}`;
    } else d += `L ${svgPoint(b)}`;
    paths.push(d);
  }
  for (const c of (profile.circles ?? []).filter((c) => !c.construction && c.radius > 0)) {
    bounds.push({ x: c.x - c.radius, z: c.z - c.radius }, { x: c.x + c.radius, z: c.z + c.radius });
    const r = svgNumber(c.radius);
    paths.push(`M ${svgPoint({ x: c.x - c.radius, z: c.z })} A ${r} ${r} 0 1 0 ${svgPoint({ x: c.x + c.radius, z: c.z })} A ${r} ${r} 0 1 0 ${svgPoint({ x: c.x - c.radius, z: c.z })} Z`);
  }
  return svgFromPaths(paths, bounds, title);
}

export function sketchFeatureSvg(sketch: SketchFeature) {
  if (sketch.generatedPath) {
    if (sketch.generatedPath.kind === "helix") throw new Error("SVG requires a planar sketch");
    const points = generatedPathPoints(sketch.generatedPath).map((p) => ({ x: p.x, z: p.y }));
    return svgFromPaths([points.map((p, i) => `${i ? "L" : "M"} ${svgPoint(p)}`).join(" ")], points, sketch.name);
  }
  if (sketch.profile.shape === "drawn") return sketchProfileSvg(sketch.profile.geometry, sketch.name);
  const profile = sketch.profile;
  if (profile.shape === "rectangle") {
    const x = profile.width / 2, z = profile.depth / 2;
    const points = [{ x: -x, z: -z }, { x, z: -z }, { x, z }, { x: -x, z }];
    return svgFromPaths([points.map((p, i) => `${i ? "L" : "M"} ${svgPoint(p)}`).join(" ") + " Z"], points, sketch.name);
  }
  const rx = profile.diameter / 2, ry = profile.elliptical ? profile.radius2 ?? rx : rx;
  return svgFromPaths([`M ${svgNumber(-rx)} 0 A ${svgNumber(rx)} ${svgNumber(ry)} 0 1 0 ${svgNumber(rx)} 0 A ${svgNumber(rx)} ${svgNumber(ry)} 0 1 0 ${svgNumber(-rx)} 0 Z`], [{ x: -rx, z: -ry }, { x: rx, z: ry }], sketch.name);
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
