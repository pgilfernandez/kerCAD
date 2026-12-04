import * as THREE from "three";
import type { ExtrudeFeature, ParametricDocument, ParametricVector3, SketchFeature } from "@/types/parametric";
import { generatedPathPoints } from "@/lib/parametricPaths";
import { parametricTransformMatrix } from "@/lib/parametricWorkplane";

export const normalizeSweepProgress = (value: number | undefined) => Number.isFinite(value) ? Math.min(100, Math.max(0, value!)) : 100;
export const snapSweepProgress = (value: number, snapping: boolean) => normalizeSweepProgress(snapping ? Math.round(value) : Math.round(value * 10) / 10);
export type SweepPathPoint = ParametricVector3 & { pathDistance?: number };

export function pointAtPathProgress(points: SweepPathPoint[], progress: number) {
  if (!points.length) return new THREE.Vector3();
  const vectors = points.map((point) => new THREE.Vector3(point.x, point.y, point.z));
  const lengths = vectors.slice(1).map((point, index) => points[index + 1].pathDistance !== undefined && points[index].pathDistance !== undefined
    ? points[index + 1].pathDistance! - points[index].pathDistance! : point.distanceTo(vectors[index]));
  let distance = lengths.reduce((sum, length) => sum + length, 0) * normalizeSweepProgress(progress) / 100;
  for (let index = 0; index < lengths.length; index++) {
    if (distance <= lengths[index]) return vectors[index].clone().lerp(vectors[index + 1], lengths[index] ? distance / lengths[index] : 0);
    distance -= lengths[index];
  }
  return vectors[vectors.length - 1].clone();
}

/** Follow the same connected-segment order and curve directions as the sweep kernel. */
export function sweepSketchPoints(sketch: SketchFeature): ParametricVector3[] {
  if (sketch.generatedPath) return generatedPathPoints(sketch.generatedPath);
  const circle = (x: number, y: number, rx: number, ry: number) => Array.from({ length: 257 }, (_, index) => {
    const angle = index / 256 * Math.PI * 2;
    return { x: x + Math.cos(angle) * rx, y: y + Math.sin(angle) * ry, z: 0 };
  });
  if (sketch.profile.shape === "circle") return circle(0, 0, sketch.profile.diameter / 2, sketch.profile.elliptical ? sketch.profile.radius2 ?? sketch.profile.diameter / 2 : sketch.profile.diameter / 2);
  if (sketch.profile.shape === "rectangle") {
    const x = sketch.profile.width / 2, y = sketch.profile.depth / 2;
    return [{ x: -x, y: -y, z: 0 }, { x, y: -y, z: 0 }, { x, y, z: 0 }, { x: -x, y, z: 0 }, { x: -x, y: -y, z: 0 }];
  }
  const geometry = sketch.profile.geometry;
  const segments = geometry.segments.filter((segment) => !segment.construction);
  const circles = (geometry.circles ?? []).filter((item) => !item.construction);
  if (!segments.length && circles.length === 1) return circle(circles[0].x, circles[0].z, circles[0].radius, circles[0].radius);
  const degree = new Map<string, number>();
  segments.forEach((segment) => [segment.startId, segment.endId].forEach((id) => degree.set(id, (degree.get(id) ?? 0) + 1)));
  let current = [...degree].find(([, count]) => count === 1)?.[0] ?? segments[0]?.startId;
  const remaining = new Set(segments);
  const points: ParametricVector3[] = [];
  while (remaining.size) {
    const segment = [...remaining].find((item) => item.startId === current || item.endId === current);
    if (!segment) return [];
    remaining.delete(segment);
    const forward = segment.startId === current;
    const next = forward ? segment.endId : segment.startId;
    const from = geometry.points.find((point) => point.id === current), to = geometry.points.find((point) => point.id === next);
    if (!from || !to) return [];
    const curved = segment.kind !== "line";
    const steps = curved ? 256 : 1;
    const c1 = (forward ? from.handleOut : from.handleIn) ?? from;
    const c2 = (forward ? to.handleIn : to.handleOut) ?? to;
    let start = 0, sweep = 0, radius = 0;
    if (segment.kind === "arc" && segment.center) {
      start = Math.atan2(from.z - segment.center.z, from.x - segment.center.x);
      let end = Math.atan2(to.z - segment.center.z, to.x - segment.center.x);
      const positive = forward ? segment.clockwise !== false : segment.clockwise === false;
      if (positive) while (end <= start) end += Math.PI * 2;
      else while (end >= start) end -= Math.PI * 2;
      sweep = end - start;
      radius = Math.hypot(from.x - segment.center.x, from.z - segment.center.z);
    }
    for (let index = points.length ? 1 : 0; index <= steps; index++) {
      const t = index / steps, u = 1 - t;
      if (segment.kind === "arc" && segment.center) points.push({ x: segment.center.x + Math.cos(start + sweep * t) * radius, y: segment.center.z + Math.sin(start + sweep * t) * radius, z: 0 });
      else if (curved) points.push({ x: u ** 3 * from.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * to.x, y: u ** 3 * from.z + 3 * u ** 2 * t * c1.z + 3 * u * t ** 2 * c2.z + t ** 3 * to.z, z: 0 });
      else points.push({ x: from.x * u + to.x * t, y: from.z * u + to.z * t, z: 0 });
    }
    current = next;
  }
  return points;
}

export function sweepWorldPath(document: ParametricDocument, feature: ExtrudeFeature) {
  const sketch = document.features.find((item): item is SketchFeature => item.kind === "sketch" && item.id === feature.pathSketchId);
  if (!sketch || sketch.suppressed) return [];
  const source = document.objects.find((object) => object.id === sketch.objectId);
  const owner = document.objects.find((object) => object.id === feature.objectId);
  const ownerMatrix = owner ? parametricTransformMatrix(owner.transform) : new THREE.Matrix4();
  const localMatrix = parametricTransformMatrix(feature.transform).multiply(ownerMatrix.clone().invert())
    .multiply(source ? parametricTransformMatrix(source.transform) : new THREE.Matrix4())
    .multiply(parametricTransformMatrix({ position: { x: sketch.x, y: sketch.y, z: sketch.offset }, rotation: sketch.rotation }));
  let distance = 0;
  let previous: THREE.Vector3 | null = null;
  return sweepSketchPoints(sketch).map((point): SweepPathPoint => {
    const vector = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(localMatrix);
    if (previous) distance += vector.distanceTo(previous);
    previous = vector.clone();
    vector.applyMatrix4(ownerMatrix);
    return { x: vector.x, y: vector.y, z: vector.z, pathDistance: distance };
  });
}
