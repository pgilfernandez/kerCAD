import { beforeAll, describe, expect, it, vi } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sweepWireProgress } from "@/lib/sweepWireProgress";
import { createEmptyDocument, createStarterDocument, createParametricObject, createDrawnSketchFeature, createSketchFeature, createExtrudeFeature } from "@/lib/parametricDocument";
import { buildParametricModel, exportParametricStep } from "@/lib/parametricKernel";

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const { registerShellKernels } = await import("@/lib/shellKernel");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  return { loadBrepWithOcct: () => ready ??= (async () => {
    registerShellKernels(brep, await OcctKernel.init({ wasm }));
    return brep;
  })() };
});

let brep: typeof import("brepjs");
beforeAll(async () => { brep = await (await import("@/lib/brepKernel")).loadBrepWithOcct(); });


describe("partial sweep with the real OCCT kernel", () => {
  it("uses arc length across unequal connected edges", () => {
    const wire = brep.unwrap(brep.wire([brep.line([0, 0, 0], [10, 0, 0]), brep.line([10, 0, 0], [10, 30, 0])]));
    const partial = sweepWireProgress(brep, wire, 50);
    expect(brep.shape(partial).length()).toBeCloseTo(20, 6);
    expect(brep.shape(partial).endPoint()).toEqual([10, 10, 0]);
    expect(sweepWireProgress(brep, wire, 100)).toBe(wire);
  });
  it("preserves circular geometry", () => {
    const wire = brep.unwrap(brep.wire([brep.threePointArc([10, 0, 0], [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10, 0], [0, 10, 0])]));
    const partial = sweepWireProgress(brep, wire, 50);
    expect(brep.shape(partial).length()).toBeCloseTo(Math.PI * 10 / 4, 5);
    expect(brep.getCurveType(brep.getEdges(partial)[0])).toBe("CIRCLE");
  });
  it("splits native cubic curves by length, rather than their parameter", () => {
    const edge = brep.unwrap(brep.bezier([[0, 0, 0], [0, 80, 0], [10, 1, 0], [60, 1, 0]]));
    const wire = brep.unwrap(brep.wire([edge]));
    const partial = sweepWireProgress(brep, wire, 35);
    expect(brep.shape(partial).length() / brep.shape(wire).length()).toBeCloseTo(.35, 4);
  });
  it("follows reversed native edges and keeps the requested start", () => {
    const backwards = brep.flipOrientation(brep.line([10, 0, 0], [0, 0, 0]));
    const wire = brep.unwrap(brep.wire([backwards as import("brepjs").Edge, brep.line([10, 0, 0], [10, 30, 0])]));
    const partial = sweepWireProgress(brep, wire, 75);
    expect(brep.shape(partial).startPoint()).toEqual([0, 0, 0]);
    expect(brep.shape(partial).endPoint()).toEqual([10, 20, 0]);
  });
  it("opens a closed circular spine at the requested percentage", () => {
    const wire = brep.unwrap(brep.wireLoop([brep.circle(10)]));
    const partial = sweepWireProgress(brep, wire, 75);
    expect(brep.shape(partial).length()).toBeCloseTo(Math.PI * 15, 5);
    expect(brep.shape(partial).isClosed()).toBe(false);
  });
  it("supports generated helices", () => {
    const wire = brep.helix(10, 30, 15);
    const partial = sweepWireProgress(brep, wire, 25);
    expect(brep.shape(partial).length() / brep.shape(wire).length()).toBeCloseTo(.25, 4);
    expect(brep.shape(partial).endPoint()[2]).toBeCloseTo(7.5, 3);
  });
  it("builds a partial solid, an empty result at zero, and restores the full sweep", async () => {
    const document = createEmptyDocument(123);
    const object = createParametricObject(1);
    document.objects.push(object);
    const path = createDrawnSketchFeature(1, { points: [{ id: "a", x: 0, z: 0 }, { id: "b", x: 0, z: 40 }], segments: [{ id: "line", startId: "a", endId: "b", kind: "line" }] });
    path.objectId = object.id;
    const profile = createSketchFeature("circle", 2);
    profile.profile = { shape: "circle", diameter: 4 };
    profile.objectId = object.id;
    profile.rotation = { x: 90, y: 0, z: 0 };
    const feature = createExtrudeFeature(profile.id, 1, false);
    feature.objectId = object.id;
    feature.pathSketchId = path.id;
    feature.pathProgress = 50;
    document.features.push(path, profile, feature);
    const partial = await buildParametricModel(document);
    expect(partial.failedFeatureId).toBeNull();
    expect(partial.mesh?.metrics.volume).toBeCloseTo(Math.PI * 4 * 20, 2);
    const exported = brep.unwrap(await brep.importSTEP(await exportParametricStep(document)));
    expect(brep.unwrap(brep.measureVolume(exported))).toBeCloseTo(Math.PI * 4 * 20, 2);

    feature.pathProgress = 0;
    const empty = await buildParametricModel(document);
    expect(empty.failedFeatureId).toBeNull();
    expect(empty.mesh).toBeNull();
    expect(empty.completedFeatureIds).toContain(feature.id);
    feature.pathProgress = 100;
    const full = await buildParametricModel(document);
    expect(full.failedFeatureId).toBeNull();
    expect(full.mesh?.metrics.volume).toBeCloseTo(Math.PI * 4 * 40, 2);
    const existing = createStarterDocument(456);
    const baseVolume = (await buildParametricModel(existing)).mesh!.metrics.volume;
    feature.objectId = existing.objects[0].id;
    feature.pathProgress = 0;
    existing.features.push(path, profile, feature);
    const unchanged = await buildParametricModel(existing);
    expect(unchanged.failedFeatureId).toBeNull();
    expect(unchanged.mesh?.metrics.volume).toBeCloseTo(baseVolume, 4);
    const baseExport = brep.unwrap(await brep.importSTEP(await exportParametricStep(existing)));
    expect(brep.unwrap(brep.measureVolume(baseExport))).toBeCloseTo(baseVolume, 4);

  });
});
