import { beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as brep from "brepjs";
import { OcctKernel } from "occt-wasm";
import { registerShellKernels, shellWithCorners } from "@/lib/shellKernel";

beforeAll(async () => {
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  registerShellKernels(brep, await OcctKernel.init({ wasm }));
});

function concavePrism() {
  const face = brep.unwrap(brep.polygon([[0, 0, 0], [30, 0, 0], [30, 10, 0], [10, 10, 0], [10, 30, 0], [0, 30, 0]]));
  return brep.unwrap(brep.extrude(face, [0, 0, 20]));
}

describe("Shell corners with the real OpenCascade kernel", () => {
  it("makes sharp internal corners instead of rounding a concave prism", () => {
    const solid = concavePrism();
    const openFaces = brep.faceFinder().inDirection("Z").when((face) => Math.abs(brep.faceCenter(face)[2] - 20) < 1e-6).findAll(solid);
    expect(openFaces).toHaveLength(1);
    const rounded = brep.unwrap(shellWithCorners(brep, solid, openFaces, 2, "rounded"));
    const sharp = brep.unwrap(shellWithCorners(brep, solid, openFaces, 2, "sharp"));
    expect(brep.isValid(rounded)).toBe(true);
    expect(brep.isValid(sharp)).toBe(true);
    const direct = brep.castShape(brep.getKernel("kercad-shell-sharp").shell(solid.wrapped, openFaces.map((face) => face.wrapped), 2));
    expect(brep.unwrap(brep.measureVolume(direct))).toBeCloseTo(brep.unwrap(brep.measureVolume(sharp)), 6);
    expect(brep.faceFinder().ofSurfaceType("CYLINDRE").findAll(rounded).length).toBeGreaterThan(0);
    expect(brep.faceFinder().ofSurfaceType("CYLINDRE").findAll(sharp)).toHaveLength(0);
    expect(brep.unwrap(brep.measureVolume(sharp))).not.toBeCloseTo(brep.unwrap(brep.measureVolume(rounded)), 4);
    expect(brep.getBounds(sharp)).toEqual(brep.getBounds(rounded));
    // Switching a later operation back to rounded must not retain sharp mode.
    const legacy = brep.unwrap(shellWithCorners(brep, solid, openFaces, 2));
    expect(brep.unwrap(brep.measureVolume(legacy))).toBeCloseTo(brep.unwrap(brep.measureVolume(rounded)), 6);
  });

  it("restores the default kernel after an invalid sharp operation", () => {
    const solid = concavePrism();
    const normal = brep.getKernel();
    expect(shellWithCorners(brep, solid, [], 2, "sharp").ok).toBe(false);
    expect(brep.getKernel()).toBe(normal);
  });

  it.each(["rounded", "sharp"] as const)("hollows a box with a blind cylindrical cut using %s corners", (mode) => {
    const solid = brep.unwrap(brep.cut(brep.box(20, 20, 20), brep.translate(brep.cylinder(5, 20), [10, 10, 10])));
    const faces = brep.faceFinder().inDirection("Z").when((face) => Math.abs(brep.faceCenter(face)[2] - 20) < 1e-6).findAll(solid);
    expect(faces).toHaveLength(1);
    expect(brep.shell(solid, faces, 2).ok).toBe(false);
    const hollow = brep.unwrap(shellWithCorners(brep, solid, faces, 2, mode));
    expect(brep.isValid(hollow)).toBe(true);
    expect(brep.getSolids(hollow)).toHaveLength(2);
    const expected = mode === "sharp" ? (8000 - Math.PI * 25 * 10) - (16 * 16 * 18 - Math.PI * 49 * 12) : 4418.51307437108;
    expect(brep.unwrap(brep.measureVolume(hollow))).toBeCloseTo(expected, 4);
    expect(brep.getBounds(hollow)).toEqual(brep.getBounds(solid));
    // At the top the 2 mm outer wall and the 2 mm wall around the blind hole
    // remain, while the region between them is open.
    for (const [position, material] of [
      [[1, 10, 19], true], [[16, 10, 19], true],
      [[17.5, 10, 19], false], [[14, 10, 19], false], [[10, 10, 9], true],
    ] as const) {
      const sample = brep.translate(brep.box(0.2, 0.2, 0.2), [position[0] - 0.1, position[1] - 0.1, position[2] - 0.1]);
      const common = brep.unwrap(brep.intersect(hollow, sample));
      expect(brep.unwrap(brep.measureVolume(common))).toBeCloseTo(material ? 0.008 : 0, 6);
    }
  });

  it.each(["rounded", "sharp"] as const)("recovers %s shells on fused coplanar faces", (mode) => {
    const solid = brep.unwrap(brep.fuse(brep.box(30, 20, 20), brep.translate(brep.box(20, 30, 20), [15, 0, 0])));
    const faces = brep.faceFinder().inDirection("Z").when((face) => Math.abs(brep.faceCenter(face)[2] - 20) < 1e-6).findAll(solid);
    expect(faces.length).toBeGreaterThan(1);
    const hollow = brep.unwrap(shellWithCorners(brep, solid, faces, 2, mode));
    expect(brep.isValid(hollow)).toBe(true);
    expect(brep.unwrap(brep.measureVolume(hollow))).toBeCloseTo(mode === "sharp" ? 6192 : 6176.5486677646195, 4);
  });

  it("does not expand a partially selected coplanar opening", () => {
    const solid = brep.unwrap(brep.fuse(brep.box(30, 20, 20), brep.translate(brep.box(20, 30, 20), [15, 0, 0])));
    const faces = brep.faceFinder().inDirection("Z").when((face) => Math.abs(brep.faceCenter(face)[2] - 20) < 1e-6).findAll(solid);
    expect(shellWithCorners(brep, solid, [faces[0]], 2).ok).toBe(false);
  });

  it("opens the top of a cylinder fused into a box corner with rounded joins", () => {
    const shape = brep.unwrap(brep.fuse(
      brep.translate(brep.box(20, 20, 20), [-10, -10, 0]),
      brep.translate(brep.cylinder(10, 31), [10, -10, 0]),
    ));
    const faces = brep.faceFinder().inDirection("Z").when((face) => Math.abs(brep.faceCenter(face)[2] - 31) < 1e-6).findAll(shape);
    const originalKernel = brep.getKernel();
    const hollow = brep.unwrap(shellWithCorners(brep, shape, faces, 2, "rounded"));
    expect(brep.getKernel()).toBe(originalKernel);
    expect(brep.isValid(hollow)).toBe(true);
    expect(brep.getSolids(hollow)).toHaveLength(1);
    expect(brep.getBounds(hollow)).toEqual(brep.getBounds(shape));
    // The global sharp-join algorithm can return a formally valid shape with
    // the box left solid. Do not silently accept that partial hollowing.
    expect(shellWithCorners(brep, shape, faces, 2, "sharp").ok).toBe(false);
    for (const [position, material] of [
      [[10, -10, 30], false], [[19, -10, 30], true],
      [[17, -10, 30], false], [[-9, 0, 10], true], [[-5, 0, 10], false],
      [[0, 0, 1], true], [[10, -10, 1], true],
    ] as const) {
      const sample = brep.translate(brep.box(0.2, 0.2, 0.2), [position[0] - 0.1, position[1] - 0.1, position[2] - 0.1]);
      const common = brep.unwrap(brep.intersect(hollow, sample));
      expect(brep.unwrap(brep.measureVolume(common)), position.join(",")).toBeCloseTo(material ? 0.008 : 0, 6);
    }
  });
});
