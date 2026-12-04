import { describe, expect, it } from "vitest";
import { createDrawnSketchFeature, createEmptyDocument, createSketchFeature, createExtrudeFeature, createParametricObject, normalizeParametricDocument } from "@/lib/parametricDocument";
import { normalizeSweepProgress, pointAtPathProgress, snapSweepProgress, sweepSketchPoints, sweepWorldPath } from "@/lib/sweepProgress";

describe("sweep progress", () => {
  it("snaps handle movement to whole percentages only when snapping is enabled", () => {
    expect(snapSweepProgress(37.46, true)).toBe(37);
    expect(snapSweepProgress(37.56, true)).toBe(38);
    expect(snapSweepProgress(37.46, false)).toBe(37.5);
    expect(snapSweepProgress(-1.4, true)).toBe(0);
    expect(snapSweepProgress(101.4, false)).toBe(100);
  });
  it("keeps legacy sweeps complete and clamps stored percentages", () => {
    expect(normalizeSweepProgress(undefined)).toBe(100);
    expect(normalizeSweepProgress(NaN)).toBe(100);
    expect(normalizeSweepProgress(-5)).toBe(0);
    expect(normalizeSweepProgress(105)).toBe(100);
    const document = createEmptyDocument(1);
    const object = createParametricObject(1);
    document.objects.push(object);
    const profile = createSketchFeature("circle", 1), path = createSketchFeature("rectangle", 2);
    profile.objectId = object.id; path.objectId = object.id;
    const feature = createExtrudeFeature(profile.id, 1, false);
    feature.objectId = object.id; feature.pathSketchId = path.id;
    document.features.push(profile, path, feature);
    expect(normalizeParametricDocument(document).features.find((item) => item.id === feature.id)).toMatchObject({ pathProgress: 100 });
    feature.pathProgress = 37.5;
    expect(normalizeParametricDocument(JSON.parse(JSON.stringify(document))).features.find((item) => item.id === feature.id)).toMatchObject({ pathProgress: 37.5 });
  });

  it("follows connected edges in either stored direction and measures length, not segment count", () => {
    const path = createDrawnSketchFeature(1, {
      points: [{ id: "a", x: 0, z: 0 }, { id: "b", x: 10, z: 0 }, { id: "c", x: 10, z: 30 }],
      segments: [{ id: "ab", startId: "a", endId: "b", kind: "line" }, { id: "cb", startId: "c", endId: "b", kind: "line" }],
    });
    const points = sweepSketchPoints(path);
    expect(pointAtPathProgress(points, 0).toArray()).toEqual([0, 0, 0]);
    expect(pointAtPathProgress(points, 50).toArray()).toEqual([10, 10, 0]);
    expect(pointAtPathProgress(points, 100).toArray()).toEqual([10, 30, 0]);
  });

  it("places the handle on a path transformed through different objects and the sweep operation", () => {
    const document = createEmptyDocument(1);
    const source = createParametricObject(1), owner = createParametricObject(2);
    source.transform.position = { x: 30, y: 0, z: 10 };
    owner.transform.position = { x: 10, y: 0, z: 0 };
    document.objects.push(source, owner);
    const path = createDrawnSketchFeature(1, { points: [{ id: "a", x: 0, z: 0 }, { id: "b", x: 20, z: 0 }], segments: [{ id: "ab", startId: "a", endId: "b", kind: "line" }] });
    path.objectId = source.id;
    const feature = createExtrudeFeature("profile", 1, false);
    feature.objectId = owner.id; feature.pathSketchId = path.id;
    feature.transform.position = { x: 0, y: 5, z: 0 };
    document.features.push(path, feature);
    expect(pointAtPathProgress(sweepWorldPath(document, feature), 50).toArray()).toEqual([40, 5, 10]);
  });

  it("keeps percentages consistent with the kernel under nonuniform object scaling", () => {
    const document = createEmptyDocument(1);
    const source = createParametricObject(1), owner = createParametricObject(2);
    owner.transform.scale.x = 2;
    document.objects.push(source, owner);
    const path = createDrawnSketchFeature(1, { points: [{ id: "a", x: 0, z: 0 }, { id: "b", x: 10, z: 0 }, { id: "c", x: 10, z: 30 }], segments: [{ id: "ab", startId: "a", endId: "b", kind: "line" }, { id: "bc", startId: "b", endId: "c", kind: "line" }] });
    path.objectId = source.id;
    const feature = createExtrudeFeature("profile", 1, false);
    feature.objectId = owner.id; feature.pathSketchId = path.id;
    document.features.push(path, feature);
    expect(pointAtPathProgress(sweepWorldPath(document, feature), 50).toArray()).toEqual([10, 12.5, 0]);
  });
});
