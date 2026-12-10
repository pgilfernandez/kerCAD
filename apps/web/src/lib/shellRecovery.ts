import type { Brep } from "@/lib/brepKernel";
import type { ValidSolid, Face, Dimension } from "brepjs";

type Shape = ValidSolid;

function overlapArea(brep: Brep, a: Face<Dimension>, b: Face<Dimension>) {
  const kernel = brep.getKernel();
  const common = brep.castShape(kernel.intersect(a.wrapped, b.wrapped));
  try { return Math.abs(kernel.area(common.wrapped)); }
  finally { common.delete(); }
}

/** Unify Boolean seams only when the complete opening survives unchanged. */
export function simplifyShellInput(brep: Brep, shape: Shape, faces: Face[]) {
  const simplified = brep.simplify(shape);
  if (!simplified.ok || !brep.isValid(simplified.value)) return null;
  const candidates = brep.getFaces<"3D">(simplified.value);
  if (candidates.length >= brep.getFaces(shape).length) return null;
  const selected: Face[] = [];
  let covered = 0;
  for (const candidate of candidates) {
    const area = brep.unwrap(brep.measureArea(candidate));
    const overlap = faces.reduce((sum, face) => sum + overlapArea(brep, candidate, face), 0);
    const tolerance = Math.max(1e-8, area * 1e-7);
    if (overlap <= tolerance) continue;
    // A selected fragment must never turn into an opening of a larger face.
    if (Math.abs(area - overlap) > tolerance) return null;
    selected.push(candidate);
    covered += overlap;
  }
  const requested = faces.reduce((sum, face) => sum + brep.unwrap(brep.measureArea(face)), 0);
  if (!selected.length || Math.abs(covered - requested) > Math.max(1e-8, requested * 1e-7)) return null;
  return { shape: simplified.value, faces: selected };
}

/** Recover inward shells whose closing face has inner wires (blind holes).
 * Offset the complete skin, solidify its cavity and extend only its opening caps.
 * This uses the requested offset joins and the exact requested wall thickness.
 */
export function shellFromClosedOffset(brep: Brep, shape: Shape, faces: Face[], thickness: number, sharpKernel?: string) {
  if (thickness <= 0 || !faces.length || faces.some((face) => brep.faceGeomType(face) !== "PLANE")) return null;
  // The native thick-solid builder with no closing faces produces the closed
  // offset skin. Bypass shell's public nonempty-selection check for this step.
  const offset = sharpKernel
    ? brep.ok(brep.castShape(brep.getKernel(sharpKernel).shell(shape.wrapped, [], thickness)))
    : brep.offset(shape, -thickness);
  if (!offset.ok) return null;
  const solid = brep.solidFromShell(offset.value);
  if (!solid.ok || !brep.isValid(solid.value)) return null;
  const originalVolume = brep.unwrap(brep.measureVolume(shape));
  const cavityVolume = brep.unwrap(brep.measureVolume(solid.value));
  if (cavityVolume <= 0 || cavityVolume >= originalVolume) return null;

  const shifted = faces.map((face) => {
    const normal = brep.normalAt(face);
    return { face: brep.translate(face, normal.map((value) => -thickness * value) as [number, number, number]), normal, matched: false };
  });
  let cavity = solid.value;
  const caps: Face[] = [];
  for (const candidate of brep.getFaces<"3D">(cavity)) {
    if (brep.faceGeomType(candidate) !== "PLANE") continue;
    const normal = brep.normalAt(candidate);
    const area = brep.unwrap(brep.measureArea(candidate));
    const matches = shifted.filter((opening) => opening.normal.reduce((sum, value, axis) => sum + value * normal[axis], 0) > 1 - 1e-8);
    const overlaps = matches.map((opening) => ({ opening, area: overlapArea(brep, candidate, opening.face) }));
    const covered = overlaps.reduce((sum, overlap) => sum + overlap.area, 0);
    if (covered <= Math.max(1e-8, area * 1e-7)) continue;
    if (Math.abs(covered - area) > Math.max(1e-8, area * 1e-7)) return null;
    for (const overlap of overlaps) if (overlap.area > 1e-8) overlap.opening.matched = true;
    caps.push(candidate);
  }
  if (!caps.length || shifted.some((opening) => !opening.matched)) return null;
  const epsilon = Math.min(1e-5, thickness * 1e-4);
  for (const cap of caps) {
    const normal = brep.normalAt(cap);
    const start = brep.translate(cap, normal.map((value) => -epsilon * value) as [number, number, number]);
    const oriented = brep.unwrap(brep.orientedFace(start));
    const planar = brep.unwrap(brep.planarFace(oriented));
    const extension = brep.extrude(planar as typeof planar & typeof oriented, normal.map((value) => (thickness + 2 * epsilon) * value) as [number, number, number]);
    if (!extension.ok) return null;
    const joined = brep.fuse(cavity, extension.value);
    if (!joined.ok) return null;
    cavity = joined.value;
  }
  const result = brep.cut(shape, cavity);
  return result.ok ? result : null;
}
