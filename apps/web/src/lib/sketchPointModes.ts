import type { SketchProfile } from "@/types/workplane";
import { updateAutoSmoothNodes } from "@/lib/sketchAutoSmooth";
import { splitSketchPointHandles } from "@/lib/sketchSplitHandles";
import { sketchConstraintUsesSegment } from "@/lib/sketchConstraints";

export function setSketchPointModes(profile: SketchProfile, ids: string[], mode: "corner" | "smooth" | "autoSmooth" | "split"): SketchProfile {
  // Resolve automatic controls before disabling their automatic updates.
  updateAutoSmoothNodes(profile);
  if (mode === "split") return splitSketchPointHandles(profile, ids);
  const next = structuredClone(profile);
  const selectedIds = new Set(ids);
  for (const id of selectedIds) {
    const point = next.points.find((candidate) => candidate.id === id);
    if (!point) continue;
    if (mode === "smooth" && (point.mode === "autoSmooth" || point.mode === "smooth")) {
      point.mode = "smooth";
      continue;
    }
    point.mode = mode;
    if (mode === "corner") {
      point.handleIn = undefined;
      point.handleOut = undefined;
      next.segments = next.segments.map((segment) => (segment.startId === id || segment.endId === id) && segment.kind !== "arc" ? { ...segment, kind: "line" as const } : segment);
    } else {
      const convertedIds = new Set(next.segments.filter((segment) => (segment.startId === id || segment.endId === id) && segment.kind !== "arc").map((segment) => segment.id));
      next.segments = next.segments.map((segment) => convertedIds.has(segment.id) ? { ...segment, kind: "bezier" as const } : segment);
      next.constraints = (next.constraints ?? []).filter((constraint) => ![...convertedIds].some((segmentId) => sketchConstraintUsesSegment(constraint, segmentId)));
      const points = new Map(next.points.map((candidate) => [candidate.id, candidate]));
      const incoming = next.segments.find((segment) => segment.endId === id);
      const outgoing = next.segments.find((segment) => segment.startId === id);
      const previous = incoming ? points.get(incoming.startId) : null;
      const following = outgoing ? points.get(outgoing.endId) : null;
      const tangent = previous && following
        ? { x: (following.x - previous.x) / 6, z: (following.z - previous.z) / 6 }
        : previous
          ? { x: (point.x - previous.x) / 6, z: (point.z - previous.z) / 6 }
          : following
            ? { x: (following.x - point.x) / 6, z: (following.z - point.z) / 6 }
            : { x: 0, z: 0 };
      point.handleIn = { x: point.x - tangent.x, z: point.z - tangent.z };
      point.handleOut = { x: point.x + tangent.x, z: point.z + tangent.z };
      for (const segment of next.segments.filter((candidate) => convertedIds.has(candidate.id))) {
        const other = points.get(segment.startId === id ? segment.endId : segment.startId);
        if (!other || selectedIds.has(other.id)) continue;
        const control = { x: other.x + (point.x - other.x) / 3, z: other.z + (point.z - other.z) / 3 };
        if (segment.startId === id) other.handleIn = control;
        else other.handleOut = control;
      }
      point.mode = mode;
    }
  }
  return next;
}
