import { describe, expect, it, vi } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { operationToolbarDocument } from "../fixtures/operationToolbarDocument";
import { createStarterDocument, createSketchFeature, createExtrudeFeature, createShellFeature } from "@/lib/parametricDocument";

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const { registerShellKernels } = await import("@/lib/shellKernel");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  return { loadBrepWithOcct: () => ready ??= OcctKernel.init({ wasm }).then((kernel) => { registerShellKernels(brep, kernel); return brep; }) };
});

describe("Shell corner changes in an existing operation history", () => {
  it("rebuilds and exports the reported cylinder fused into a box corner", async () => {
    const { buildParametricModel, exportParametricStep } = await import("@/lib/parametricKernel");
    const document = createStarterDocument();
    const objectId = document.objects[0].id;
    const circle = createSketchFeature("circle", 2);
    circle.objectId = objectId;
    circle.profile = { shape: "circle", diameter: 20 };
    const cylinder = createExtrudeFeature(circle.id, 2, false);
    cylinder.objectId = objectId;
    cylinder.distance = 31;
    cylinder.transform.position.x = 10;
    cylinder.transform.position.y = -10;
    document.features.push(circle, cylinder);
    const shell = createShellFeature(1);
    shell.objectId = objectId;
    shell.faceReferenceIds = ["cylinder-top"];
    document.topologyReferences.push({
      id: "cylinder-top", name: "Top", objectId, sourceFeatureId: cylinder.id,
      reference: { origin: `${cylinder.id}:result`, role: "top", hint: { entityType: "face", centroid: [10, -10, 31], normal: [0, 0, 1], area: Math.PI * 100, surfaceType: "plane" } },
    });
    document.features.push(shell);
    const model = await buildParametricModel(document);
    expect(model.warning).toBeFalsy();
    expect(model.failedFeatureId).toBeFalsy();
    expect(model.objectRecords).toHaveLength(1);
    const blob = await exportParametricStep(document);
    const brep = await import("brepjs");
    const reimported = brep.unwrap(await brep.importSTEP(blob));
    expect(brep.isValid(reimported)).toBe(true);
    expect(brep.unwrap(brep.measureVolume(reimported))).toBeCloseTo(6560.496670165829, 4);
  });
  it("rebuilds the reported box and blind-hole project, including a later cut", async () => {
    const { buildParametricModel } = await import("@/lib/parametricKernel");
    const document = createStarterDocument();
    const objectId = document.objects[0].id;
    const circle = createSketchFeature("circle", 2);
    circle.objectId = objectId;
    circle.profile = { shape: "circle", diameter: 10 };
    const hole = createExtrudeFeature(circle.id, 2, false);
    hole.objectId = objectId;
    hole.operation = "cut";
    hole.distance = 20;
    hole.transform.position.z = 10;
    document.features.push(circle, hole);
    const shell = createShellFeature(1);
    shell.objectId = objectId;
    shell.faceReferenceIds = ["shell-top"];
    document.topologyReferences.push({
      id: "shell-top", name: "Top", objectId, sourceFeatureId: hole.id,
      reference: { origin: `${hole.id}:result`, role: "top", hint: { entityType: "face", centroid: [0, 0, 20], normal: [0, 0, 1], area: 400 - Math.PI * 25, surfaceType: "plane" } },
    });
    document.features.push(shell);
    const first = await buildParametricModel(document);
    expect(first.warning).toBeFalsy();
    expect(first.failedFeatureId).toBeFalsy();
    expect(first.objectRecords).toHaveLength(1);
    const cutProfile = createSketchFeature("rectangle", 3);
    cutProfile.objectId = objectId;
    cutProfile.profile = { shape: "rectangle", width: 4, depth: 4 };
    const laterCut = createExtrudeFeature(cutProfile.id, 3, false);
    laterCut.objectId = objectId;
    laterCut.operation = "cut";
    laterCut.distance = 20;
    laterCut.transform.position.x = 9;
    document.features.push(cutProfile, laterCut);
    const next = await buildParametricModel(document);
    expect(next.warning).toBeFalsy();
    expect(next.failedFeatureId).toBeFalsy();
    expect(next.objectRecords).toHaveLength(1);
  });
  it.each([0, 3])("rebuilds later Booleans when switching corner modes with tool offset %s", async (offset) => {
    const { buildParametricModel } = await import("@/lib/parametricKernel");
    const document = operationToolbarDocument();
    document.objects[1].transform.position.x = offset;
    const shell = document.features.find((feature) => feature.kind === "shell")!;
    for (const mode of ["rounded", "sharp", "rounded", "sharp"] as const) {
      shell.cornerType = mode;
      const result = await buildParametricModel(document);
      expect(result.warning, mode).toBeFalsy();
      expect(result.failedFeatureId).toBeFalsy();
      expect(result.objectRecords.length).toBeGreaterThan(0);
    }
  });
});
