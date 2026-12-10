import { describe, expect, it } from "vitest";
import type { SketchProfile } from "@/types/workplane";
import { splitSketchPointHandles } from "@/lib/sketchSplitHandles";
import { updateAutoSmoothNodes } from "@/lib/sketchAutoSmooth";

const corner = (): SketchProfile => ({
  points: [
    { id: "a", x: -12, z: 0, mode: "corner" },
    { id: "b", x: 0, z: 0, mode: "corner" },
    { id: "c", x: 0, z: 18, mode: "corner" },
  ],
  segments: [
    { id: "ab", startId: "a", endId: "b", kind: "line" },
    { id: "bc", startId: "b", endId: "c", kind: "line" },
  ],
});

function expectStraightEdges(profile: SketchProfile) {
  for (const segment of profile.segments) {
    const start = profile.points.find((point) => point.id === segment.startId)!;
    const end = profile.points.find((point) => point.id === segment.endId)!;
    const a = start.handleOut!, b = end.handleIn!;
    for (let step = 0; step <= 20; step++) {
      const t = step / 20, u = 1 - t;
      for (const axis of ["x", "z"] as const) {
        const sampled = u ** 3 * start[axis] + 3 * u ** 2 * t * a[axis] + 3 * u * t ** 2 * b[axis] + t ** 3 * end[axis];
        expect(sampled).toBeCloseTo(start[axis] + t * (end[axis] - start[axis]), 10);
      }
    }
  }
}

describe("split sketch handles", () => {
  it("keeps both adjoining edges straight instead of smoothing a corner", () => {
    const profile = updateAutoSmoothNodes(splitSketchPointHandles(corner(), ["b"]));
    expect(profile.points[1].handleIn).toEqual({ x: -4, z: 0 });
    expect(profile.points[1].handleOut).toEqual({ x: 0, z: 6 });
    expect(profile.points[1].mode).toBe("split");
    expectStraightEdges(profile);
  });

  it("preserves a closed polygon when several corners are converted together", () => {
    const profile = corner();
    profile.segments.push({ id: "ca", startId: "c", endId: "a", kind: "line" });
    splitSketchPointHandles(profile, ["a", "b", "c"]);
    expectStraightEdges(profile);
  });

  it("preserves existing curves and their controls when unlocking handles", () => {
    const profile = corner();
    profile.segments[0].kind = "bezier";
    profile.points[0].handleOut = { x: -8, z: 5 };
    profile.points[1].handleIn = { x: -3, z: -2 };
    profile.points[1].mode = "smooth";
    splitSketchPointHandles(profile, ["b"]);
    expect(profile.points[0].handleOut).toEqual({ x: -8, z: 5 });
    expect(profile.points[1].handleIn).toEqual({ x: -3, z: -2 });
    expect(profile.points[1].handleOut).toEqual({ x: 0, z: 6 });
  });

  it("leaves arcs unchanged and supports an open endpoint", () => {
    const profile = corner();
    profile.segments[0] = { ...profile.segments[0], kind: "arc", center: { x: -6, z: 0 } };
    const arc = structuredClone(profile.segments[0]);
    splitSketchPointHandles(profile, ["b", "c"]);
    expect(profile.segments[0]).toEqual(arc);
    expect(profile.points[1].handleIn).toBeUndefined();
    expect(profile.points[2].handleIn).toEqual({ x: 0, z: 12 });
    expect(profile.points[2].handleOut).toBeUndefined();
  });
});
