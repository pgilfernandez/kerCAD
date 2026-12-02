import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { appendBitmapTrace, traceBitmap } from "@/lib/bitmapTrace";
import { createEmptyDocument, createParametricObject } from "@/lib/parametricDocument";
import { parametricTransformMatrix } from "@/lib/parametricWorkplane";
import { validateDrawnSketchProfile } from "@/lib/sketchProfileValidation";

function bitmap(rows: string[]) {
  const data = new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((pixel) => {
    const level = pixel === "#" ? 0 : 255;
    return [level, level, level, pixel === " " ? 0 : 255];
  })));
  return { data, width: rows[0].length, height: rows.length, colorSpace: "srgb" } as const;
}

describe("bitmap tracing", () => {
  const size = { width: 40, height: 40 };

  it("preserves holes and keeps diagonally touching pixels separate", () => {
    for (const image of [bitmap(["###", "#.#", "###"]), bitmap(["#.", ".#"])]) {
      const traced = traceBitmap(image, 128, false, size);
      expect(traced.status).toBe("ready");
      if (traced.status !== "ready") throw new Error("Missing bitmap outlines");
      expect(validateDrawnSketchProfile(traced.profile)).toMatchObject({ valid: true, closedContourCount: 2 });
    }
  });

  it("inverts the threshold without filling transparent pixels", () => {
    const image = bitmap([" # "]);
    expect(traceBitmap(image, 128, false, size).status).toBe("ready");
    expect(traceBitmap(image, 128, true, size).status).toBe("empty");
    expect(traceBitmap(bitmap([" #. "]), 128, true, size).status).toBe("ready");
  });

  it("removes isolated speckles and rounds retained corners with editable curves", () => {
    const image = bitmap(["###..#", "###...", "###..."]);
    const result = traceBitmap(image, 128, false, size, { speckles: 1, smooth: 0.5, optimize: 0.6 });
    if (result.status !== "ready") throw new Error("Missing bitmap outlines");
    expect(validateDrawnSketchProfile(result.profile)).toMatchObject({ valid: true, closedContourCount: 1 });
    expect(result.profile.segments.some((segment) => segment.kind === "bezier")).toBe(true);
  });

  it("reduces raster steps at a sampling width of 4096 pixels", () => {
    const image = bitmap(Array.from({ length: 64 }, (_, y) => "#".repeat(2000 + y) + ".".repeat(2096 - y)));
    const detail = traceBitmap(image, 128, false, size);
    const optimized = traceBitmap(image, 128, false, size, { speckles: 0, smooth: 0, optimize: 0.8 });
    if (detail.status !== "ready" || optimized.status !== "ready") throw new Error("Missing bitmap outlines");
    expect(optimized.profile.segments.length).toBeLessThan(detail.profile.segments.length);
    expect(validateDrawnSketchProfile(optimized.profile)).toMatchObject({ valid: true, closedContourCount: 1 });
  });

  it("places the scaled raster sketch on the source plane with a physical extrusion height", () => {
    const image = bitmap(["#.", ".."]);
    const traced = traceBitmap(image, 128, false, { width: 100, height: 30 });
    if (traced.status !== "ready") throw new Error("Missing bitmap outlines");
    const document = createEmptyDocument();
    const source = createParametricObject(1);
    source.transform = { position: { x: 10, y: 20, z: 30 }, rotation: { x: 90, y: 0, z: 0 }, scale: { x: 2, y: 0.6, z: 3 } };
    document.objects.push(source);
    const extrusionId = appendBitmapTrace(document, traced.profile, source, 7);
    const extrusion = document.features.find((feature) => feature.id === extrusionId);
    if (extrusion?.kind !== "extrude") throw new Error("Missing bitmap extrusion");
    const sketch = document.features.find((feature) => feature.id === extrusion.sketchId);
    const object = document.objects.find((candidate) => candidate.id === extrusion.objectId);
    if (sketch?.kind !== "sketch" || sketch.profile.shape !== "drawn" || !object) throw new Error("Missing bitmap sketch");
    expect(sketch).toMatchObject({ objectId: object.id, plane: "XY", x: 0, y: 0, offset: 0 });
    expect(object.transform.scale).toEqual({ x: 1, y: 1, z: 1 });
    const matrix = parametricTransformMatrix(object.transform);
    const positions = sketch.profile.geometry.points.flatMap(({ x, z }) => [0, extrusion.distance].map((height) => new Vector3(x, z, height).applyMatrix4(matrix).toArray()));
    const bounds = [0, 1, 2].map((axis) => {
      const coordinates = positions.map((point) => point[axis]);
      return [Math.round(Math.min(...coordinates)), Math.round(Math.max(...coordinates))];
    });
    expect(bounds).toEqual([[-40, 10], [13, 20], [30, 45]]);
  });

  it("adds only a visible sketch at zero height", () => {
    const document = createEmptyDocument();
    const source = createParametricObject(1, { x: 2, y: 3, z: 4 });
    source.transform.rotation.x = 45;
    document.objects.push(source);
    const traced = traceBitmap(bitmap(["##", "##"]), 128, false, size);
    if (traced.status !== "ready") throw new Error("Missing bitmap outlines");
    const id = appendBitmapTrace(document, traced.profile, source, 0);
    expect(document.features).toMatchObject([{ id, kind: "sketch", visible: true, objectId: document.objects[1].id }]);
    expect(document.objects[1].transform).toEqual(source.transform);
  });
});
