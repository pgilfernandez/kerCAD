import { createDrawnSketchFeature, createExtrudeFeature } from "@/lib/parametricDocument";
import { addParametricObject } from "@/lib/parametricObjects";
import { objectPlacementForWorkplane } from "@/lib/parametricWorkplane";
import { sketchProfileFromSvg } from "@/lib/svgImport";
import { validateDrawnSketchProfile } from "@/lib/sketchProfileValidation";
import type { ParametricDocument } from "@/types/parametric";
import type { SketchProfile } from "@/types/workplane";

function svgOperationName(fileName: string) {
  const withoutExtension = fileName.replace(/\.svg$/i, "").trim();
  return withoutExtension || "Imported SVG";
}

export function appendSvgProfileAsParametricExtrusion(document: ParametricDocument, profile: SketchProfile, fileName: string, selectedObjectId: string | null) {
  const validation = validateDrawnSketchProfile(profile);
  if (!validation.valid) throw new Error(validation.diagnostics[0]?.message ?? "The SVG does not contain a valid closed profile.");

  const name = svgOperationName(fileName);
  return appendProfileAsParametricExtrusion(document, profile, selectedObjectId, { name, sketchName: `${name} · Sketch` });
}

export function appendProfileAsParametricSketch(document: ParametricDocument, profile: SketchProfile, selectedObjectId: string | null, names?: { name: string; sketchName: string }) {
  let objectId = selectedObjectId && document.objects.some((object) => object.id === selectedObjectId) ? selectedObjectId : null;
  if (!objectId) {
    objectId = addParametricObject(document, document.workplane.origin);
    const object = document.objects.find((candidate) => candidate.id === objectId);
    if (object) {
      const placement = objectPlacementForWorkplane(document.workplane);
      object.transform.position = placement.position;
      object.transform.rotation = placement.rotation;
      if (names) object.name = names.name;
    }
  }

  const sketch = createDrawnSketchFeature(document.features.filter((feature) => feature.kind === "sketch" && feature.purpose === "user").length + 1, profile);
  sketch.objectId = objectId;
  if (names) sketch.name = names.sketchName;
  document.features.push(sketch);
  return { objectId, sketch };
}

export function appendProfileAsParametricExtrusion(document: ParametricDocument, profile: SketchProfile, selectedObjectId: string | null, names?: { name: string; sketchName: string }) {
  const { objectId, sketch } = appendProfileAsParametricSketch(document, profile, selectedObjectId, names);
  sketch.visible = false;

  const extrusion = createExtrudeFeature(sketch.id, document.features.filter((feature) => feature.kind === "extrude").length + 1, false);
  extrusion.objectId = objectId;
  if (names) extrusion.name = names.name;
  extrusion.dependencies = [{ type: "feature", id: sketch.id }];
  document.features.push(extrusion);

  return {
    objectId,
    sketchId: sketch.id,
    extrusionId: extrusion.id,
    segmentCount: profile.segments.length,
    circleCount: profile.circles?.length ?? 0,
  };
}

export function importSvgAsParametricExtrusion(document: ParametricDocument, source: string, fileName: string, selectedObjectId: string | null) {
  return appendSvgProfileAsParametricExtrusion(document, sketchProfileFromSvg(source), fileName, selectedObjectId);
}
