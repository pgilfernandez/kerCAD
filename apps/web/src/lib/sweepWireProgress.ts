import * as THREE from "three";
import type { Edge, Wire } from "brepjs";
import type { Brep } from "@/lib/brepKernel";
import { normalizeSweepProgress } from "@/lib/sweepProgress";

/** Keep analytic lines/arcs and split native spline curves rather than faceting the spine. */
export function sweepWireProgress(brep: Brep, wire: Wire, percentage: number): Wire {
  const progress = normalizeSweepProgress(percentage);
  if (progress >= 100) return wire;
  if (progress <= 0) throw new Error("An empty sweep has no wire.");
  const remaining = new Set(brep.getEdges(wire));
  let endpoint = new THREE.Vector3(...brep.shape(wire).startPoint());
  let distance = brep.shape(wire).length() * progress / 100;
  const kept: Edge[] = [];
  const orient = (edge: Edge, reversed: boolean) => (brep.getOrientation(edge) === "backward") === reversed ? edge : brep.flipOrientation(edge) as Edge;
  while (remaining.size && distance > 1e-8) {
    const candidates = [...remaining].map((edge) => {
      const curve = brep.shape(edge);
      const start = new THREE.Vector3(...curve.startPoint()), end = new THREE.Vector3(...curve.endPoint());
      const closed = start.distanceToSquared(end) < 1e-12;
      const reversed = closed ? brep.getOrientation(edge) === "backward" : end.distanceToSquared(endpoint) < start.distanceToSquared(endpoint);
      return { edge, curve, reversed, gap: Math.min(start.distanceToSquared(endpoint), end.distanceToSquared(endpoint)) };
    });
    const item = candidates.reduce((a, b) => a.gap <= b.gap ? a : b);
    remaining.delete(item.edge);
    const length = item.curve.length();
    if (length <= distance + 1e-8) {
      kept.push(orient(item.edge, item.reversed));
      distance -= length;
      endpoint = new THREE.Vector3(...(item.reversed ? item.curve.startPoint() : item.curve.endPoint()));
      continue;
    }
    const type = brep.getCurveType(item.edge);
    const at = (t: number) => item.curve.pointAt(item.reversed ? 1 - t : t);
    let t = distance / length;
    if (type === "BSPLINE_CURVE" || type === "BEZIER_CURVE") {
      const kernel = brep.getKernel();
      const [first, last] = kernel.curveParameters(item.edge.wrapped);
      let low = 0, high = 1;
      for (let iteration = 0; iteration < 28; iteration++) {
        t = (low + high) / 2;
        const parameter = first + (last - first) * (item.reversed ? 1 - t : t);
        const parts = kernel.curveSplit(item.edge.wrapped, parameter).map((part) => brep.castShape(part) as Edge);
        const partialLength = brep.shape(parts[item.reversed ? 1 : 0]).length();
        parts.forEach((part) => part.delete());
        if (Math.abs(partialLength - distance) < Math.max(1e-8, length * 1e-8)) break;
        if (partialLength < distance) low = t; else high = t;
      }
    } else if (type !== "LINE" && type !== "CIRCLE") {
      // Invert arc length numerically; normalized spline parameters are not length fractions.
      const steps = 2048;
      const samples = Array.from({ length: steps + 1 }, (_, index) => new THREE.Vector3(...at(index / steps)));
      const lengths = samples.slice(1).map((point, index) => point.distanceTo(samples[index]));
      let target = lengths.reduce((sum, value) => sum + value, 0) * distance / length;
      for (let index = 0; index < lengths.length; index++) {
        if (target <= lengths[index]) { t = (index + target / Math.max(lengths[index], 1e-15)) / steps; break; }
        target -= lengths[index];
      }
    }
    if (type === "LINE") kept.push(brep.line(at(0), at(t)));
    else if (type === "CIRCLE") kept.push(brep.threePointArc(at(0), at(t / 2), at(t)));
    else if (type === "BSPLINE_CURVE" || type === "BEZIER_CURVE") {
      const kernel = brep.getKernel();
      const [first, last] = kernel.curveParameters(item.edge.wrapped);
      const parameter = first + (last - first) * (item.reversed ? 1 - t : t);
      const parts = kernel.curveSplit(item.edge.wrapped, parameter);
      const chosen = brep.castShape(parts[item.reversed ? 1 : 0]) as Edge;
      // The discarded half has its own native handle.
      brep.castShape(parts[item.reversed ? 0 : 1]).delete();
      kept.push(orient(chosen, item.reversed));
    } else {
      kept.push(brep.unwrap(brep.bsplineApprox(Array.from({ length: 257 }, (_, index) => at(t * index / 256)), { tolerance: .0001 })) as Edge);
    }
    distance = 0;
  }
  return brep.unwrap(brep.wire(kept));
}
