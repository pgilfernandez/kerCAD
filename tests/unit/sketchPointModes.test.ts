import { describe, expect, it } from "vitest";
import type { SketchProfile } from "@/types/workplane";
import { setSketchPointModes } from "@/lib/sketchPointModes";
import { updateAutoSmoothNodes } from "@/lib/sketchAutoSmooth";

function automaticCurve(): SketchProfile {
  return updateAutoSmoothNodes({
    points: [
      { id: "a", x: -30, z: 0, mode: "split", handleOut: { x: -20, z: 8 } },
      { id: "b", x: 0, z: 0, mode: "autoSmooth" },
      { id: "c", x: 0, z: 12, mode: "split", handleIn: { x: 4, z: 9 } },
    ],
    segments: [
      { id: "ab", startId: "a", endId: "b", kind: "bezier" },
      { id: "bc", startId: "b", endId: "c", kind: "bezier" },
    ],
  });
}

describe("leaving automatic sketch smoothing", () => {
  it.each(["smooth", "split"] as const)("keeps every control and edge when changing to %s", (mode) => {
    const original = automaticCurve();
    const result = updateAutoSmoothNodes(setSketchPointModes(structuredClone(original), ["b"], mode));
    const expected = structuredClone(original);
    expected.points[1].mode = mode;
    expect(result).toEqual(expected);
    // Unequal edge lengths intentionally produce unequal handle lengths.
    expect(Math.hypot(result.points[1].handleIn!.x, result.points[1].handleIn!.z)).toBeCloseTo(10);
    expect(Math.hypot(result.points[1].handleOut!.x, result.points[1].handleOut!.z)).toBeCloseTo(4);
  });

  it.each(["smooth", "split"] as const)("freezes the latest automatic controls for %s", (mode) => {
    const profile = automaticCurve();
    profile.points[2].x = 9;
    const expected = updateAutoSmoothNodes(structuredClone(profile));
    expected.points[1].mode = mode;
    const result = updateAutoSmoothNodes(setSketchPointModes(profile, ["b"], mode));
    expect(result).toEqual(expected);
    result.points[2].x = 30;
    const handles = structuredClone(result.points[1]);
    updateAutoSmoothNodes(result);
    expect(result.points[1]).toEqual(handles);
  });

  it.each(["smooth", "split"] as const)("preserves all controls when several automatic nodes become %s", (mode) => {
    const profile = automaticCurve();
    profile.points[0].mode = "autoSmooth";
    const expected = updateAutoSmoothNodes(structuredClone(profile));
    expected.points[0].mode = mode;
    expected.points[1].mode = mode;
    expect(updateAutoSmoothNodes(setSketchPointModes(profile, ["a", "b"], mode))).toEqual(expected);
  });
});
