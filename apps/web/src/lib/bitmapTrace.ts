import { appendProfileAsParametricExtrusion, appendProfileAsParametricSketch } from "@/lib/svgParametricImport";
import { fitBitmapOutline } from "@/lib/bitmapCurveFit";
import type { ParametricDocument, ParametricObject } from "@/types/parametric";
import type { SketchProfile } from "@/types/workplane";

type Point = { x: number; y: number };
export type BitmapTraceDetails = { speckles: number; smooth: number; optimize: number };
export const defaultBitmapTraceDetails: BitmapTraceDetails = { speckles: 2, smooth: 1.2, optimize: 0.2 };
const maxSegments = 1500;

// Each pair joins two edges of a cell, indexed clockwise from its top.
// The two saddle cases keep diagonally touching pixels separate.
const cellEdges = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]],
  [[2, 3]], [[0, 2]], [[0, 1], [2, 3]], [[1, 2]], [[1, 3]], [[0, 1]], [[3, 0]], [],
];

const cornerX = [-0.5, 0.5, 0.5, -0.5];
const cornerY = [-0.5, -0.5, 0.5, 0.5];

function luminance(data: Uint8ClampedArray, offset: number) {
  const alpha = data[offset + 3] / 255;
  return (0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]) * alpha + 255 * (1 - alpha);
}

export async function sampleTraceImage(dataUrl: string, resolution: number) {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, resolution / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error();
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

export function traceBitmap({ data, width, height }: ImageData, threshold: number, invert: boolean, size: { width: number; height: number },
  { speckles, smooth, optimize }: BitmapTraceDetails = { speckles: 0, smooth: 0, optimize: 0 }) {
  const stride = width + 2;
  const mask = new Uint8Array(stride * (height + 2));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (!data[offset + 3]) continue;
      const grayscale = luminance(data, offset);
      if (invert ? grayscale > threshold : grayscale <= threshold) mask[(y + 1) * stride + x + 1] = 1;
    }
  }

  const visited = new Uint8Array(stride * (height + 1));
  const neighbors = [-stride, 1, stride, -1];
  const crossing = (cell: number, enter: number) => {
    const x = cell % stride;
    const y = Math.floor(cell / stride);
    const exit = (enter + 1) % 4;
    const from = { x: x + cornerX[enter], y: y + cornerY[enter] };
    const to = { x: x + cornerX[exit], y: y + cornerY[exit] };
    let t = 0.5;
    if (Math.min(from.x, to.x, from.y, to.y) >= 0 && Math.max(from.x, to.x) < width && Math.max(from.y, to.y) < height) {
      const a = 4 * (Math.floor(from.y) * width + Math.floor(from.x));
      const b = 4 * (Math.floor(to.y) * width + Math.floor(to.x));
      const first = luminance(data, a);
      const second = luminance(data, b);
      // Gray samples carry information about fractional coverage. Keep the
      // midpoint for binary images and for padding or transparent cutouts.
      if (data[a + 3] && data[b + 3] && Math.abs(first - second) > 1e-8 &&
        (first > 1e-8 && first < 255 - 1e-8 || second > 1e-8 && second < 255 - 1e-8)) {
        t = Math.max(0.05, Math.min(0.95, (threshold - first) / (second - first)));
      }
    }
    return interpolate(from, to, t);
  };
  const edgesAt = (cell: number) => cellEdges[mask[cell] | (mask[cell + 1] << 1) | (mask[cell + stride + 1] << 2) | (mask[cell + stride] << 3)];
  const profile: SketchProfile = { points: [], segments: [] };
  const toSketch = ({ x, y }: Point) => ({ x: (x / width - 0.5) * size.width, z: (0.5 - y / height) * size.height });

  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const start = y * stride + x;
      const edges = edgesAt(start);
      for (let index = 0; index < edges.length; index++) {
        if (visited[start] & (1 << index)) continue;
        const loop: Point[] = [];
        let cell = start;
        let enter = edges[index][0];
        let edgeIndex = index;
        do {
          if (loop.length >= 250_000) return { status: "complex" as const };
          visited[cell] |= 1 << edgeIndex;
          loop.push(crossing(cell, enter));
          const edge = edgesAt(cell)[edgeIndex];
          const exit = edge[0] === enter ? edge[1] : edge[0];
          cell += neighbors[exit];
          enter = (exit + 2) % 4;
          edgeIndex = edgesAt(cell).findIndex((pair) => pair.includes(enter));
        } while (cell !== start || edgeIndex !== index);
        const area = loop.reduce((sum, point, i) => {
          const next = loop[(i + 1) % loop.length];
          return sum + point.x * next.y - point.y * next.x;
        }, 0) / 2;
        if (Math.abs(area) <= speckles) continue;
        const corners = loop.filter((point, i) => {
          const before = loop[(i + loop.length - 1) % loop.length];
          const after = loop[(i + 1) % loop.length];
          return Math.abs((point.x - before.x) * (after.y - point.y) - (point.y - before.y) * (after.x - point.x)) > 1e-8;
        });
        // Account for half a pixel of quantization on each axis before
        // applying the user's tolerance. Tiny loops keep their full detail.
        const tolerance = Math.SQRT1_2 + optimize;
        const outline = optimize ? simplifyOutline(corners, corners.length > 8 ? tolerance : optimize) : corners;
        if (profile.points.length + outline.length > maxSegments) return { status: "complex" as const };
        const points: SketchProfile["points"] = [];
        const addPoint = (point: Point, handles?: Pick<SketchProfile["points"][number], "handleIn" | "handleOut">) => {
          points.push({ id: `bitmap-point-${profile.points.length + points.length}`, ...toSketch(point), ...handles });
        };
        if (smooth && outline.length > 8) {
          for (const node of fitBitmapOutline(outline, smooth, tolerance)) {
            addPoint(node, { handleIn: node.handleIn && toSketch(node.handleIn), handleOut: node.handleOut && toSketch(node.handleOut) });
          }
        } else for (let i = 0; i < outline.length; i++) {
          const point = outline[i];
          if (!smooth) { addPoint(point); continue; }
          const before = outline[(i + outline.length - 1) % outline.length];
          const after = outline[(i + 1) % outline.length];
          const approach = Math.min(0.25, smooth / Math.hypot(before.x - point.x, before.y - point.y));
          const departure = Math.min(0.25, smooth / Math.hypot(after.x - point.x, after.y - point.y));
          const entry = interpolate(point, before, approach);
          const exit = interpolate(point, after, departure);
          addPoint(entry, { handleOut: toSketch(interpolate(entry, point, 2 / 3)) });
          addPoint(exit, { handleIn: toSketch(interpolate(exit, point, 2 / 3)) });
        }
        if (profile.points.length + points.length > maxSegments) return { status: "complex" as const };
        for (let i = 0; i < points.length; i++) {
          const point = points[i];
          profile.segments.push({ id: `bitmap-edge-${point.id}`, startId: point.id, endId: points[(i + 1) % points.length].id, kind: point.handleOut ? "bezier" : "line" });
        }
        profile.points.push(...points);
      }
    }
  }
  if (!profile.points.length) return { status: "empty" as const };
  return { status: "ready" as const, profile };
}

function interpolate(from: Point, to: Point, fraction: number): Point {
  return { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction };
}

// Split a closed contour into two open chains before applying Douglas?Peucker.
function simplifyOutline(points: Point[], tolerance: number) {
  const first = points[0];
  let split = 1;
  let diameter = 0;
  for (let i = 1; i < points.length; i++) {
    const distance = (points[i].x - first.x) ** 2 + (points[i].y - first.y) ** 2;
    if (distance > diameter) { diameter = distance; split = i; }
  }
  const chain = [...points, first];
  const keep = new Uint8Array(chain.length);
  keep[0] = keep[split] = keep[points.length] = 1;
  const ranges = [[0, split], [split, points.length]];
  let comparisons = 0;
  while (ranges.length) {
    const [start, end] = ranges.pop()!;
    comparisons += end - start - 1;
    if (comparisons > 4_000_000) return points;
    const a = chain[start];
    const b = chain[end];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let farthest = -1;
    let error = tolerance * tolerance;
    for (let i = start + 1; i < end; i++) {
      const point = chain[i];
      const t = lengthSq ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq)) : 0;
      const distance = (point.x - a.x - t * dx) ** 2 + (point.y - a.y - t * dy) ** 2;
      if (distance > error) { error = distance; farthest = i; }
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      ranges.push([start, farthest], [farthest, end]);
    }
  }
  const simplified = points.filter((_, i) => keep[i]);
  return simplified.length >= 3 ? simplified : points;
}

export function appendBitmapTrace(document: ParametricDocument, profile: SketchProfile, source: ParametricObject, height: number) {
  const created = height === 0
    ? appendProfileAsParametricSketch(document, profile, null)
    : appendProfileAsParametricExtrusion(document, profile, null);
  const object = document.objects.find((candidate) => candidate.id === created.objectId)!;
  object.transform.position = { ...source.transform.position };
  object.transform.rotation = { ...source.transform.rotation };
  object.expanded = true;
  if ("sketch" in created) return created.sketch.id;
  const extrusion = document.features.find((candidate) => candidate.id === created.extrusionId);
  if (extrusion?.kind === "extrude") extrusion.distance = height;
  return created.extrusionId;
}
