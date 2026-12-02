import { appendProfileAsParametricExtrusion } from "@/lib/svgParametricImport";
import type { ParametricDocument, ParametricObject } from "@/types/parametric";
import type { SketchProfile } from "@/types/workplane";

type Point = { x: number; y: number };
const maxSegments = 1500;

// Each pair joins two edges of a cell, indexed clockwise from its top.
// The two saddle cases keep diagonally touching pixels separate.
const cellEdges = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]],
  [[2, 3]], [[0, 2]], [[0, 1], [2, 3]], [[1, 2]], [[1, 3]], [[0, 1]], [[3, 0]], [],
];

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

export function traceBitmap({ data, width, height }: ImageData, threshold: number, invert: boolean, size: { width: number; height: number }) {
  const stride = width + 2;
  const mask = new Uint8Array(stride * (height + 2));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3] / 255;
      const grayscale = (0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]) * alpha + 255 * (1 - alpha);
      if (alpha > 0 && (invert ? grayscale > threshold : grayscale <= threshold)) mask[(y + 1) * stride + x + 1] = 1;
    }
  }

  const vertexStride = stride * 2;
  const neighbors = new Map<number, number[]>();
  const connect = (a: number, b: number) => {
    const adjacent = neighbors.get(a);
    if (adjacent) adjacent.push(b);
    else neighbors.set(a, [b]);
  };
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const corner = y * stride + x;
      const edges = cellEdges[mask[corner] | (mask[corner + 1] << 1) | (mask[corner + stride + 1] << 2) | (mask[corner + stride] << 3)];
      if (!edges.length) continue;
      const topLeft = (2 * y) * vertexStride + 2 * x;
      const vertices = [topLeft + 1, topLeft + vertexStride + 2, topLeft + 2 * vertexStride + 1, topLeft + vertexStride];
      for (const [first, second] of edges) {
        connect(vertices[first], vertices[second]);
        connect(vertices[second], vertices[first]);
      }
    }
  }

  const outlines: Point[][] = [];
  let segmentCount = 0;
  for (const start of neighbors.keys()) {
    const loop: Point[] = [];
    let vertex = start;
    let previous = -1;
    do {
      loop.push({ x: (vertex % vertexStride - 1) / 2, y: (Math.floor(vertex / vertexStride) - 1) / 2 });
      const [a, b] = neighbors.get(vertex)!;
      neighbors.delete(vertex);
      const next = a === previous ? b : a;
      previous = vertex;
      vertex = next;
    } while (vertex !== start);
    const outline = loop.filter((point, index) => {
      const before = loop[(index + loop.length - 1) % loop.length];
      const after = loop[(index + 1) % loop.length];
      return (point.x - before.x) * (after.y - point.y) !== (point.y - before.y) * (after.x - point.x);
    });
    segmentCount += outline.length;
    if (segmentCount > maxSegments) return { status: "complex" as const };
    outlines.push(outline);
  }
  if (!outlines.length) return { status: "empty" as const };

  const profile: SketchProfile = { points: [], segments: [] };
  for (const outline of outlines) {
    const points = outline.map(({ x, y }, index) => ({
      id: `bitmap-point-${profile.points.length + index}`,
      x: (x / width - 0.5) * size.width,
      z: (0.5 - y / height) * size.height,
    }));
    profile.segments.push(...points.map((point, index) => ({
      id: `bitmap-edge-${point.id}`,
      startId: point.id,
      endId: points[(index + 1) % points.length].id,
      kind: "line" as const,
    })));
    profile.points.push(...points);
  }
  return { status: "ready" as const, profile };
}

export function appendBitmapTrace(document: ParametricDocument, profile: SketchProfile, source: ParametricObject, height: number) {
  const { objectId, extrusionId } = appendProfileAsParametricExtrusion(document, profile, null);
  const object = document.objects.find((candidate) => candidate.id === objectId)!;
  const extrusion = document.features.find((candidate) => candidate.id === extrusionId)!;
  object.transform.position = { ...source.transform.position };
  object.transform.rotation = { ...source.transform.rotation };
  object.expanded = true;
  if (extrusion.kind === "extrude") extrusion.distance = height;
  return extrusionId;
}
