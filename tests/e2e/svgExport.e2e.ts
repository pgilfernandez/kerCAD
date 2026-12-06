import { beforeAll, describe, expect, it, vi } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStarterDocument, createHoleFeature } from "@/lib/parametricDocument";
import { exportParametricFaceSvg, exportParametricFacesSvg, exportParametricStep } from "@/lib/parametricKernel";
import type { ParametricTopologyReference } from "@/types/parametric";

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



function faceReference(document: ReturnType<typeof createStarterDocument>, normal: [number, number, number], centroid: [number, number, number], area: number): ParametricTopologyReference {
  const source = document.features.at(-1)!;
  return { id: "face", name: "Face", objectId: document.objects[0].id, sourceFeatureId: source.id,
    reference: { origin: source.id + ":result", role: "planar", hint: { entityType: "face", normal, centroid, area } } };
}
describe("SVG export with the real OCCT kernel", () => {
  it("exports a side face in its own plane, preserving world scale", async () => {
    const document = createStarterDocument(1);
    document.objects[0].transform.scale = { x: 2, y: 3, z: 4 };
    const svg = await exportParametricFaceSvg(document, faceReference(document, [1, 0, 0], [20, 0, 40], 4800));
    expect(svg).toContain('width="60mm" height="80mm"');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).not.toContain('NaN');
    // STEP still uses the shared history builder and exports scaled solids.
    const step = await exportParametricStep(document);
    expect(await step.text()).toContain('ISO-10303-21');
  });
  it("includes the inner contour of a drilled planar face", async () => {
    const document = createStarterDocument(1);
    const hole = createHoleFeature(1); hole.objectId = document.objects[0].id;
    document.features.push(hole);
    const svg = await exportParametricFaceSvg(document, faceReference(document, [0, 0, 1], [0, 0, 20], 400 - Math.PI * 16));
    expect(svg).toContain('width="20mm" height="20mm"');
    expect(svg).toContain('C ');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toContain(`fill="${document.objects[0].color}" stroke="none" fill-rule="evenodd"`);
    expect(svg.match(/ Z/g)).toHaveLength(2);
  });
  it("exports multiple faces as separate closed contours without overlaps", async () => {
    const document = createStarterDocument(1);
    const svg = await exportParametricFacesSvg(document, [faceReference(document, [1, 0, 0], [10, 0, 10], 400), faceReference(document, [0, 0, 1], [0, 0, 20], 400)]);
    expect(svg).toContain('width="45mm" height="20mm"');
    expect(svg.match(/ Z/g)).toHaveLength(2);
  });
  it("preserves each object's color when exporting faces from multiple objects", async () => {
    const document = createStarterDocument(1), other = createStarterDocument(2);
    document.objects[0].color = "#112233";
    other.objects[0].color = "#cc4455";
    other.objects[0].transform.position.x = 40;
    const references = [faceReference(document, [0, 0, 1], [0, 0, 20], 400), faceReference(other, [0, 0, 1], [40, 0, 20], 400)];
    document.objects.push(...other.objects); document.features.push(...other.features);
    const svg = await exportParametricFacesSvg(document, references);
    expect(svg).toContain('fill="#112233" stroke="none"');
    expect(svg).toContain('fill="#cc4455" stroke="none"');
    expect(svg.match(/<path /g)).toHaveLength(2);
  });
  it.each(["z", "x"] as const)("keeps parallel %s-normal faces in their relative positions at different heights", async (axis) => {
    const document = createStarterDocument(1), other = createStarterDocument(2);
    const normal: [number, number, number] = axis === "z" ? [0, 0, 1] : [1, 0, 0];
    const firstCenter: [number, number, number] = axis === "z" ? [0, 0, 20] : [10, 0, 10];
    other.objects[0].transform.position = axis === "z" ? { x: 40, y: 0, z: 30 } : { x: 30, y: 40, z: 0 };
    const secondCenter: [number, number, number] = axis === "z" ? [40, 0, 50] : [40, 40, 10];
    const references = [faceReference(document, normal, firstCenter, 400), faceReference(other, normal, secondCenter, 400)];
    document.objects.push(...other.objects); document.features.push(...other.features);
    const svg = await exportParametricFacesSvg(document, references);
    expect(svg).toContain('width="60mm" height="20mm"');
    expect(svg.match(/ Z/g)).toHaveLength(2);
    // Moving only along the normal must not change the exported projection.
    other.objects[0].transform.position[axis] += 25;
    references[1].reference.hint.centroid![axis === "z" ? 2 : 0] += 25;
    expect(await exportParametricFacesSvg(document, references)).toBe(svg);
  });
  it("rejects curved faces instead of silently flattening them", async () => {
    const document = createStarterDocument(1);
    const hole = createHoleFeature(1); hole.objectId = document.objects[0].id;
    document.features.push(hole);
    await expect(exportParametricFaceSvg(document, faceReference(document, [1, 0, 0], [0, 0, 10], 2 * Math.PI * 4 * 20))).rejects.toThrow();
  });
});
