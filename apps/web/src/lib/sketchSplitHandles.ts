import type { SketchProfile } from "@/types/workplane";
import { sketchConstraintUsesSegment } from "@/lib/sketchConstraints";

/** Work on the editor's draft, preserving each incident edge's existing shape. */
export function splitSketchPointHandles(profile: SketchProfile, ids: readonly string[]): SketchProfile {
  const selected = new Set(ids);
  const points = new Map(profile.points.map((point) => [point.id, point]));
  const converted = new Set<string>();
  for (const id of selected) {
    const point = points.get(id);
    if (point) point.mode = "split";
  }
  for (const segment of profile.segments) {
    if ((!selected.has(segment.startId) && !selected.has(segment.endId)) || segment.kind === "arc") continue;
    const start = points.get(segment.startId), end = points.get(segment.endId);
    if (!start || !end) continue;
    if (segment.kind === "bezier" || segment.kind === "smooth") continue;
    // A straight cubic has both controls at one third of its own edge.
    // Set only the handles used by this edge, leaving neighbouring curves alone.
    start.handleOut = { x: start.x + (end.x - start.x) / 3, z: start.z + (end.z - start.z) / 3 };
    end.handleIn = { x: end.x + (start.x - end.x) / 3, z: end.z + (start.z - end.z) / 3 };
    segment.kind = "bezier";
    converted.add(segment.id);
  }
  if (converted.size) {
    profile.constraints = (profile.constraints ?? []).filter((constraint) => ![...converted].some((id) => sketchConstraintUsesSegment(constraint, id)));
  }
  return profile;
}
