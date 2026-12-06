import { svgFromLayers, type SvgFillLayer, svgCurvePath, svgPoint, svgContourPaths, type SvgPoint } from "@/lib/parametricSvgExport";
import { loadBrepWithOcct, type Brep, type BrepSolid } from "@/lib/brepKernel";
import { sweepWireProgress } from "@/lib/sweepWireProgress";
import { normalizeSweepProgress } from "@/lib/sweepProgress";
import type { ParametricBuildProgress } from "@/lib/parametricBuildProgress";
import { uiText } from "@/lib/kercadI18n";
import * as THREE from "three";
import { platonicPolyhedron } from "@/lib/platonicSolids";
import { isEmptyTorus, torusSweepAngle } from "@/lib/parametricTorus";
import { fibonacciPathArcs, generatedPathPoints, normalizeGeneratedPath } from "@/lib/parametricPaths";
import { shellWithCorners } from "@/lib/shellKernel";
import { gearOutlinePoints } from "@/lib/parametricGearProfile";
import { orientedMeshNormals } from "@/lib/parametricMeshNormals";
import { tubeMinimumCurvatureRadius, tubeSectionPoint } from "@/lib/tubeGeometry";
import type { AlignmentItem, AlignmentTarget } from "@/lib/parametricAlignment";
import { parametricReferenceRenderRecords } from "@/lib/parametricReferenceImport";
import type { Edge, Face, Wire } from "brepjs";
import { parametricObjectFeaturePrefixFingerprint, parametricObjectGeometryFingerprint } from "@/lib/parametricBuildState";
import { topologicallySortedParametricFeatures } from "@/lib/parametricDependencyGraph";
import { parametricTransformMatrix } from "@/lib/parametricWorkplane";
import { combineProfileSolids, extrudePlanarProfile, facesFromPlanarProfile, type PlanarBrepLoop } from "@/lib/profileBrep";
import type { BuildResult, ExtrudeFeature, ParametricDocument, ParametricObject, ParametricObjectRenderRecord, ParametricTopologyReference, PrimitiveFeature, RenderMesh, SketchFeature } from "@/types/parametric";

type AnySolid = BrepSolid;
type CompoundShape = ReturnType<Brep["compound"]>;
type RenderableShape = AnySolid | CompoundShape;
type OperationSolidState = { before: AnySolid | null; after: AnySolid; added?: AnySolid | null; removed?: AnySolid | null };
type CachedObjectSolid = { fingerprint: string; solid: AnySolid };
type CachedFeatureSolid = { fingerprint: string; objectId: string; solid: AnySolid; state?: OperationSolidState };

// This cache lives inside the long-running main build worker. B-Rep handles stay
// in that worker and are discarded automatically if cancellation restarts it.
const cachedObjectSolids = new Map<string, CachedObjectSolid>();
const cachedFeatureSolids = new Map<string, CachedFeatureSolid>();
// Context builds stop early, so keep their prefix cache separate from final-model
// render reuse. No tessellated buffers are retained here (they are transferred).
const cachedContextFeatureSolids = new Map<string, CachedFeatureSolid>();

function resultValue<T>(brep: Brep, result: ReturnType<Brep["cut"]> | ReturnType<Brep["fuse"]> | ReturnType<Brep["intersect"]> | ReturnType<Brep["fillet"]>) {
  return brep.unwrap(result) as T;
}

function refinedBooleanSolid(brep: Brep, result: ReturnType<Brep["cut"]> | ReturnType<Brep["fuse"]> | ReturnType<Brep["intersect"]>) {
  return brep.unwrap(brep.simplify(resultValue<AnySolid>(brep, result))) as AnySolid;
}

function drawnSketchFaces(brep: Brep, sketch: SketchFeature): Face[] {
  if (sketch.profile.shape !== "drawn") throw new Error(`${sketch.name}: profile is not a drawn sketch.`);
  const profile = sketch.profile.geometry;
  const points = new Map(profile.points.map((point) => [point.id, point]));
  const unused = new Map(profile.segments.filter((segment) => !segment.construction).map((segment) => [segment.id, segment]));
  const paths: Array<Array<{ segment: (typeof profile.segments)[number]; fromId: string; toId: string }>> = [];

  while (unused.size) {
    const first = unused.values().next().value;
    if (!first) break;
    const startId = first.startId;
    let currentId = startId;
    const path: Array<{ segment: (typeof profile.segments)[number]; fromId: string; toId: string }> = [];
    while (true) {
      const next = [...unused.values()].find((segment) => segment.startId === currentId || segment.endId === currentId);
      if (!next) break;
      unused.delete(next.id);
      const toId = next.startId === currentId ? next.endId : next.startId;
      path.push({ segment: next, fromId: currentId, toId });
      currentId = toId;
      if (currentId === startId) break;
    }
    if (currentId !== startId || path.length < 2) throw new Error(`${sketch.name}: close the profile before using it in a 3D operation.`);
    paths.push(path);
  }
  const loops: PlanarBrepLoop[] = [...paths.map((path) => {
    const polygon: Array<{ x: number; y: number }> = [];
    const edges = path.map(({ segment, fromId, toId }) => {
      const from = points.get(fromId);
      const to = points.get(toId);
      if (!from || !to) throw new Error(`${sketch.name}: sketch contains incomplete references.`);
      const fromVec: [number, number, number] = [from.x, from.z, 0];
      const toVec: [number, number, number] = [to.x, to.z, 0];
      polygon.push({ x: from.x, y: from.z });
      if (segment.kind === "arc" && segment.center) {
        const radius = Math.hypot(from.x - segment.center.x, from.z - segment.center.z);
        const startAngle = Math.atan2(from.z - segment.center.z, from.x - segment.center.x);
        let endAngle = Math.atan2(to.z - segment.center.z, to.x - segment.center.x);
        const forward = segment.startId === fromId;
        const positive = forward ? segment.clockwise !== false : segment.clockwise === false;
        if (positive) while (endAngle <= startAngle) endAngle += Math.PI * 2;
        else while (endAngle >= startAngle) endAngle -= Math.PI * 2;
        const sweep = endAngle - startAngle;
        const atAngle = (angle: number): [number, number, number] => [segment.center!.x + Math.cos(angle) * radius, segment.center!.z + Math.sin(angle) * radius, 0];
        // Sample only for nesting/containment classification; the actual B-Rep
        // remains an exact trimmed circle, including clockwise and major arcs.
        const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
        for (let index = 1; index < steps; index += 1) {
          const point = atAngle(startAngle + sweep * index / steps);
          polygon.push({ x: point[0], y: point[1] });
        }
        return brep.threePointArc(fromVec, atAngle(startAngle + sweep / 2), toVec);
      }
      if (segment.kind === "line" || (!from.handleIn && !from.handleOut && !to.handleIn && !to.handleOut)) return brep.line(fromVec, toVec);
      const forward = segment.startId === fromId;
      const firstHandle = forward ? from.handleOut : from.handleIn;
      const secondHandle = forward ? to.handleIn : to.handleOut;
      if (!firstHandle || !secondHandle) return brep.line(fromVec, toVec);
      return brep.unwrap(brep.bezier([
        fromVec,
        [firstHandle.x, firstHandle.z, 0],
        [secondHandle.x, secondHandle.z, 0],
        toVec,
      ])) as Edge;
    });
    const wire = brep.unwrap(brep.wireLoop(edges));
    return { polygon, payload: { wire: wire as PlanarBrepLoop["payload"]["wire"] } };
  }), ...(profile.circles ?? []).filter((circle) => !circle.construction && circle.radius > 0).map((circle) => {
    const polygon = Array.from({ length: 64 }, (_, index) => {
      const angle = index / 64 * Math.PI * 2;
      return { x: circle.x + Math.cos(angle) * circle.radius, y: circle.z + Math.sin(angle) * circle.radius };
    });
    const edge = brep.circle(circle.radius, { at: [circle.x, circle.z, 0] });
    const wire = brep.unwrap(brep.wireLoop([edge]));
    return { polygon, payload: { wire: wire as PlanarBrepLoop["payload"]["wire"] } };
  })];
  return facesFromPlanarProfile(brep, loops, sketch.name);
}

function sketchPathEdge(brep: Brep, sketch: SketchFeature, segment: import("@/types/workplane").SketchSegment, fromId: string, toId: string): Edge {
  const from = sketch.profile.shape === "drawn" ? sketch.profile.geometry.points.find((point) => point.id === fromId) : undefined;
  const to = sketch.profile.shape === "drawn" ? sketch.profile.geometry.points.find((point) => point.id === toId) : undefined;
  if (!from || !to) throw new Error(`${sketch.name}: sketch contains incomplete references.`);
  const fromVec: [number, number, number] = [from.x, from.z, 0];
  const toVec: [number, number, number] = [to.x, to.z, 0];
  if (segment.kind === "arc" && segment.center) {
    const radius = Math.hypot(from.x - segment.center.x, from.z - segment.center.z);
    const startAngle = Math.atan2(from.z - segment.center.z, from.x - segment.center.x);
    let endAngle = Math.atan2(to.z - segment.center.z, to.x - segment.center.x);
    const forward = segment.startId === fromId;
    const positive = forward ? segment.clockwise !== false : segment.clockwise === false;
    if (positive) while (endAngle <= startAngle) endAngle += Math.PI * 2;
    else while (endAngle >= startAngle) endAngle -= Math.PI * 2;
    const sweep = endAngle - startAngle;
    const atAngle = (angle: number): [number, number, number] => [segment.center!.x + Math.cos(angle) * radius, segment.center!.z + Math.sin(angle) * radius, 0];
    return brep.threePointArc(fromVec, atAngle(startAngle + sweep / 2), toVec);
  }
  if (segment.kind === "line" || (!from.handleIn && !from.handleOut && !to.handleIn && !to.handleOut)) return brep.line(fromVec, toVec);
  const forward = segment.startId === fromId;
  const firstHandle = (forward ? from.handleOut : from.handleIn) ?? from;
  const secondHandle = (forward ? to.handleIn : to.handleOut) ?? to;
  return brep.unwrap(brep.bezier([
    fromVec,
    [firstHandle.x, firstHandle.z, 0],
    [secondHandle.x, secondHandle.z, 0],
    toVec,
  ])) as Edge;
}

function sweepPathWire(brep: Brep, sketch: SketchFeature): Wire {
  if (sketch.generatedPath) {
    const path = normalizeGeneratedPath(sketch.generatedPath);
    let wire: Wire;
    if (path.kind === "helix") {
      // The OCCT WASM adapter ignores the handedness option. Reflect the
      // native helix across local XZ to reverse its winding without changing its rise.
      const helix = brep.helix(path.pitch, path.pitch * path.turns, path.radius);
      wire = path.clockwise ? brep.mirror(helix, { normal: [0, 1, 0] }) as Wire : helix;
    } else if (path.spiralType === "fibonacci") {
      wire = brep.unwrap(brep.wire(fibonacciPathArcs(path).map((arc) => {
        const vec = (t: number): [number, number, number] => { const p = arc.point(t); return [p.x, p.y, p.z]; };
        return brep.threePointArc(vec(0), vec(.5), vec(1));
      })));
    } else {
      const points = generatedPathPoints(path).map((p): [number, number, number] => [p.x, p.y, p.z]);
      const edge = brep.unwrap(brep.bsplineApprox(points, { tolerance: .001 }));
      wire = brep.unwrap(brep.wire([edge]));
    }
    return applySketchTransform(brep, wire, sketch);
  }
  if (sketch.profile.shape !== "drawn") return brep.outerWire(facesFromSketch(brep, sketch)[0]);
  const profile = sketch.profile.geometry;
  const segments = profile.segments.filter((item) => !item.construction);
  const circles = (profile.circles ?? []).filter((item) => !item.construction);
  if (!segments.length && circles.length === 1) {
    const circle = circles[0];
    return applySketchTransform(brep, brep.unwrap(brep.wireLoop([brep.circle(circle.radius, { at: [circle.x, circle.z, 0] })])), sketch);
  }
  if (!segments.length || circles.length) throw new Error(uiText("sweep.singlePath"));
  const degree = new Map<string, number>();
  for (const segment of segments) for (const id of [segment.startId, segment.endId]) degree.set(id, (degree.get(id) ?? 0) + 1);
  if ([...degree.values()].some((count) => count > 2)) throw new Error(uiText("sweep.singlePath"));
  const ends = [...degree].filter(([, count]) => count === 1);
  if (ends.length !== 0 && ends.length !== 2) throw new Error(uiText("sweep.singlePath"));
  const start = ends[0]?.[0] ?? segments[0].startId;
  let current = start;
  const unused = new Map(segments.map((segment) => [segment.id, segment]));
  const edges: Edge[] = [];
  while (unused.size) {
    const segment = [...unused.values()].find((item) => item.startId === current || item.endId === current);
    if (!segment) throw new Error(uiText("sweep.singlePath"));
    unused.delete(segment.id);
    const next = segment.startId === current ? segment.endId : segment.startId;
    edges.push(sketchPathEdge(brep, sketch, segment, current, next));
    current = next;
  }
  const wire = brep.unwrap(current === start ? brep.wireLoop(edges) : brep.wire(edges));
  return applySketchTransform(brep, wire, sketch);
}

function profileInOperationSpace<T extends Face | Wire>(brep: Brep, shape: T, sourceId: string | undefined, ownerId: string | undefined, document: ParametricDocument): T {
  const source = document.objects.find((item) => item.id === sourceId);
  const owner = document.objects.find((item) => item.id === ownerId);
  if (!source || !owner || source.id === owner.id) return shape;
  const e = parametricTransformMatrix(owner.transform).invert().multiply(parametricTransformMatrix(source.transform)).elements;
  return brep.unwrap(brep.applyMatrix(shape, {
    linear: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]],
    translation: [e[12], e[13], e[14]],
  })) as T;
}

// Positive draft shrinks the outer boundary and grows holes in the direction
// of extrusion. Use planar offsets, not scaling about a profile centroid.
function taperedFaceExtrusion(brep: Brep, face: Face, vector: [number, number, number], angle: number): AnySolid {
  const offset = Math.hypot(...vector) * Math.tan(THREE.MathUtils.degToRad(angle));
  const area = (wire: Wire) => brep.unwrap(brep.measureArea(brep.unwrap(brep.face(wire as Parameters<Brep["face"]>[0]))));
  const section = (wire: Wire, distance: number) => {
    const originalArea = area(wire);
    // Offset signs depend on the loop winding; holes often run in reverse.
    for (const signedDistance of [distance, -distance]) {
      try {
        const offsetWire = brep.unwrap(brep.offsetWire2D(wire, signedDistance, "intersection"));
        if (Math.sign(area(offsetWire) - originalArea) !== Math.sign(distance)) continue;
        const endWire = brep.translate(offsetWire, vector) as Wire;
        return brep.unwrap(brep.loft([wire, endWire], { ruled: true })) as AnySolid;
      } catch { /* Try the other winding convention. */ }
    }
    throw new Error("Invalid offset section.");
  };
  try {
    if (!Number.isFinite(angle) || Math.abs(angle) >= 90) throw new Error("Invalid taper angle.");
    if (Math.abs(offset) < 1e-7) return brep.unwrap(brep.extrude(face as Parameters<Brep["extrude"]>[0], vector)) as AnySolid;
    let solid = section(brep.outerWire(face), -offset);
    for (const hole of brep.innerWires(face)) {
      solid = refinedBooleanSolid(brep, brep.cut(solid, section(hole, offset)));
    }
    return solid;
  } catch {
    throw new Error(uiText("extrude.invalidTaper"));
  }
}

function solidFromSketch(brep: Brep, sketch: SketchFeature, feature: ExtrudeFeature, document: ParametricDocument, sourceSolid?: AnySolid | null): AnySolid {
  if (feature.pathSketchId) {
    const path = document.features.find((item): item is SketchFeature => item.kind === "sketch" && item.id === feature.pathSketchId);
    if (!path || path.suppressed) throw new Error(uiText("sweep.missingPath"));
    const fullSpine = profileInOperationSpace(brep, sweepPathWire(brep, path), path.objectId, feature.objectId, document);
    const spine = sweepWireProgress(brep, fullSpine, normalizeSweepProgress(feature.pathProgress));
    let faces: Face[];
    if (feature.profileFaceReferenceId) {
      const stored = document.topologyReferences.find((item) => item.id === feature.profileFaceReferenceId);
      const current = sourceSolid ?? (stored ? cachedFeatureSolids.get(stored.sourceFeatureId)?.solid : undefined);
      if (!stored || !current) throw new Error(uiText("sweep.missingFace"));
      faces = [resolveStoredFace(brep, document, current, stored, feature.name)];
    } else {
      if (sketch.suppressed) throw new Error(uiText("loft.missingProfile"));
      faces = facesFromSketch(brep, sketch).map((face) => profileInOperationSpace(brep, face, sketch.objectId, feature.objectId, document));
    }
    if (faces.length !== 1) throw new Error(uiText("sweep.singleProfile"));
    let face = faces[0];
    // The WASM adapter ignores PipeShell's correction flag. Correct the
    // initial section explicitly before transporting it along the spine.
    const normal = new THREE.Vector3(...brep.normalAt(face)).normalize();
    const tangent = new THREE.Vector3(...brep.shape(spine).tangentAt(0)).normalize();
    // Either normal direction defines the same perpendicular plane; choose
    // the closest one to preserve the section's in-plane orientation.
    if (normal.dot(tangent) < 0) tangent.negate();
    const axis = new THREE.Vector3().crossVectors(normal, tangent);
    if (axis.lengthSq() > 1e-12) {
      const angle = THREE.MathUtils.radToDeg(Math.atan2(axis.length(), normal.dot(tangent)));
      axis.normalize();
      face = brep.rotate(face, angle, { axis: [axis.x, axis.y, axis.z], at: brep.faceCenter(face) }) as Face;
    }
    // A helix has continuous, nonzero curvature: its Frenet normal stays
    // radial and prevents the accumulated section roll of corrected Frenet.
    // Keep corrected Frenet for arbitrary paths, which may have inflections
    // or straight segments where strict Frenet would flip the section.
    const options = { transitionMode: "right" as const, frenet: path.generatedPath?.kind === "helix", forceProfileSpineOthogonality: true };
    let solid = brep.unwrap(brep.sweep(brep.outerWire(face), spine, options)) as AnySolid;
    for (const hole of brep.innerWires(face)) {
      const tool = brep.unwrap(brep.sweep(hole, spine, options)) as AnySolid;
      solid = refinedBooleanSolid(brep, brep.cut(solid, tool));
    }
    return applyOperationTransform(brep, solid, feature.transform);
  }
  if (feature.endSketchId) {
    const end = document.features.find((item): item is SketchFeature => item.kind === "sketch" && item.id === feature.endSketchId);
    if (!end || end.suppressed || sketch.suppressed) throw new Error(uiText("loft.missingProfile"));
    const owner = document.objects.find((item) => item.id === feature.objectId);
    const localFaces = (profile: SketchFeature) => {
      let faces = facesFromSketch(brep, profile);
      const source = document.objects.find((item) => item.id === profile.objectId);
      if (source && owner && source.id !== owner.id) {
        const matrix = parametricTransformMatrix(owner.transform).invert().multiply(parametricTransformMatrix(source.transform));
        const e = matrix.elements;
        faces = faces.map((face) => brep.unwrap(brep.applyMatrix(face, {
          linear: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]],
          translation: [e[12], e[13], e[14]],
        })) as Face);
      }
      if (faces.length !== 1) throw new Error(uiText("loft.singleRegion"));
      return faces[0];
    };
    const first = localFaces(sketch), last = localFaces(end);
    const firstHoles = brep.innerWires(first), lastHoles = brep.innerWires(last);
    if (firstHoles.length !== lastHoles.length) throw new Error(uiText("loft.matchingHoles"));
    let solid = brep.unwrap(brep.loft([brep.outerWire(first), brep.outerWire(last)], { ruled: false })) as AnySolid;
    for (let index = 0; index < firstHoles.length; index++) {
      const hole = brep.unwrap(brep.loft([firstHoles[index], lastHoles[index]], { ruled: false })) as AnySolid;
      solid = refinedBooleanSolid(brep, brep.cut(solid, hole));
    }
    return applyOperationTransform(brep, solid, feature.transform);
  }
  const profile = sketch.profile;
  const taper = feature.taperAngle ?? 0;
  if (taper) {
    const normal = rotateDirection([0, 0, 1], sketch.rotation);
    const distance = feature.symmetric ? Math.abs(feature.distance) / 2 : feature.distance;
    const vector = normal.map((component) => component * distance) as [number, number, number];
    const solids = facesFromSketch(brep, sketch).map((face) => {
      const forward = taperedFaceExtrusion(brep, face, vector, taper);
      if (!feature.symmetric) return forward;
      const backward = taperedFaceExtrusion(brep, face, [-vector[0], -vector[1], -vector[2]], taper);
      return refinedBooleanSolid(brep, brep.fuse(forward, backward));
    });
    return applyOperationTransform(brep, combineProfileSolids(brep, solids), feature.transform);
  }
  if (profile.shape === "drawn") {
    const solid = applySketchTransform(brep, extrudePlanarProfile(brep, drawnSketchFaces(brep, sketch), feature.distance, feature.symmetric), sketch);
    return applyOperationTransform(brep, solid, feature.transform);
  }
  const extrusionLength = Math.abs(feature.distance);
  const centerZ = feature.symmetric ? 0 : Math.sign(feature.distance) * extrusionLength / 2;
  let solid: AnySolid;
  if (profile.shape === "rectangle") {
    solid = brep.box(profile.width, profile.depth, extrusionLength, {
      centered: true,
      at: [0, 0, centerZ],
    });
  } else if (profile.elliptical) {
    solid = extrudePlanarProfile(brep, [circleProfileFace(brep, profile)], feature.distance, feature.symmetric);
  } else {
    solid = brep.cylinder(profile.diameter / 2, extrusionLength, {
      centered: true,
      at: [0, 0, centerZ],
    });
  }
  return applyOperationTransform(brep, applySketchTransform(brep, solid, sketch), feature.transform);
}

function circleProfileFace(brep: Brep, profile: Extract<SketchFeature["profile"], { shape: "circle" }>): Face {
  const rx = profile.diameter / 2, ry = profile.elliptical ? profile.radius2 ?? rx : rx;
  const edge = profile.elliptical && rx !== ry
    ? brep.unwrap(brep.ellipse(Math.max(rx, ry), Math.min(rx, ry), { xDir: rx >= ry ? [1, 0, 0] : [0, 1, 0] }))
    : brep.circle(rx);
  const wire = brep.unwrap(brep.wireLoop([edge]));
  const face = brep.unwrap(brep.face(wire as Parameters<Brep["face"]>[0])) as Face;
  if (profile.elliptical && rx !== ry) {
    // OcctWasmAdapter currently ignores ellipse's xDir argument. Align the
    // actual face, rather than assuming which default major axis it chose.
    const bounds = brep.getBounds(face);
    const majorAlongX = bounds.xMax - bounds.xMin >= bounds.yMax - bounds.yMin;
    if (majorAlongX !== (rx >= ry)) return brep.rotate(face, 90, { axis: [0, 0, 1] }) as Face;
  }
  return face;
}

function ellipticalTubeSolid(brep: Brep, rx: number, ry: number, height: number, thickness: number): AnySolid {
  const outerFace = circleProfileFace(brep, { shape: "circle", diameter: rx * 2, radius2: ry, elliptical: true });
  const outer = brep.unwrap(brep.extrude(outerFace as Parameters<Brep["extrude"]>[0], height)) as AnySolid;
  let innerFace: Face;
  try {
    const offset = brep.unwrap(brep.offsetWire2D(brep.outerWire(outerFace), -thickness));
    innerFace = brep.unwrap(brep.face(offset as Parameters<Brep["face"]>[0])) as Face;
    const bounds = brep.getBounds(innerFace);
    if (Math.abs(bounds.xMax - bounds.xMin - 2 * (rx - thickness)) > 0.01 ||
        Math.abs(bounds.yMax - bounds.yMin - 2 * (ry - thickness)) > 0.01) throw new Error("Invalid inward ellipse offset");
  } catch {
    // Some OCCT adapters return a compound from the planar offset builder.
    // Reconstruct a smooth periodic wire through points on the parallel curve.
    const points = Array.from({ length: 128 }, (_, index): [number, number, number] => {
      const [x, y] = tubeSectionPoint(rx, ry, index / 128 * Math.PI * 2, thickness);
      return [x, y, 0];
    });
    const edge = brep.unwrap(brep.interpolateCurve(points, { periodic: true }));
    const wire = brep.unwrap(brep.wireLoop([edge]));
    innerFace = brep.unwrap(brep.face(wire as Parameters<Brep["face"]>[0])) as Face;
  }
  const inner = brep.unwrap(brep.extrude(brep.translate(innerFace, [0, 0, -1]) as Parameters<Brep["extrude"]>[0], height + 2)) as AnySolid;
  return refinedBooleanSolid(brep, brep.cut(outer, inner));
}

function facesFromSketch(brep: Brep, sketch: SketchFeature): Face[] {
  if (sketch.generatedPath) throw new Error(uiText("path.onlyPath"));
  if (sketch.profile.shape === "drawn") return drawnSketchFaces(brep, sketch).map((face) => applySketchTransform(brep, face, sketch));
  if (sketch.profile.shape === "rectangle") {
    const halfWidth = sketch.profile.width / 2;
    const halfDepth = sketch.profile.depth / 2;
    const face = brep.unwrap(brep.polygon([
      [-halfWidth, -halfDepth, 0],
      [halfWidth, -halfDepth, 0],
      [halfWidth, halfDepth, 0],
      [-halfWidth, halfDepth, 0],
    ])) as Face;
    return [applySketchTransform(brep, face, sketch)];
  }
  return [applySketchTransform(brep, circleProfileFace(brep, sketch.profile), sketch)];
}

function applySketchTransform<T extends AnySolid | Face | Wire>(brep: Brep, shape: T, sketch: SketchFeature): T {
  let transformed = shape;
  if (sketch.rotation.x) transformed = brep.rotate(transformed as AnySolid, sketch.rotation.x, { axis: [1, 0, 0] }) as unknown as T;
  if (sketch.rotation.y) transformed = brep.rotate(transformed as AnySolid, sketch.rotation.y, { axis: [0, 1, 0] }) as unknown as T;
  if (sketch.rotation.z) transformed = brep.rotate(transformed as AnySolid, sketch.rotation.z, { axis: [0, 0, 1] }) as unknown as T;
  if (sketch.x || sketch.y || sketch.offset) transformed = brep.translate(transformed as AnySolid, [sketch.x, sketch.y, sketch.offset]) as unknown as T;
  return transformed;
}

function applyOperationTransform(brep: Brep, solid: AnySolid, operation: ExtrudeFeature["transform"]): AnySolid {
  if (operation.rotation.x) solid = brep.rotate(solid, operation.rotation.x, { axis: [1, 0, 0] });
  if (operation.rotation.y) solid = brep.rotate(solid, operation.rotation.y, { axis: [0, 1, 0] });
  if (operation.rotation.z) solid = brep.rotate(solid, operation.rotation.z, { axis: [0, 0, 1] });
  if (operation.position.x || operation.position.y || operation.position.z) {
    solid = brep.translate(solid, [operation.position.x, operation.position.y, operation.position.z]);
  }
  return solid;
}

function polyhedronSolid(brep: Brep, points: Array<[number, number, number]>, faces: number[][]): AnySolid {
  const triangulated = brep.unwrap(brep.polyhedron(points, faces)) as AnySolid;
  return brep.unwrap(brep.simplify(triangulated)) as AnySolid;
}

function angularPrimitiveSolid(brep: Brep, feature: PrimitiveFeature): AnySolid {
  const halfWidth = feature.width / 2;
  const halfDepth = feature.depth / 2;
  if (feature.primitive === "pyramid") {
    const topRadius = feature.topRadius ?? 0;
    if (topRadius > 0) {
      const topDepth = topRadius * feature.depth / feature.width;
      return polyhedronSolid(brep, [
        [-halfWidth, -halfDepth, 0], [halfWidth, -halfDepth, 0], [halfWidth, halfDepth, 0], [-halfWidth, halfDepth, 0],
        [-topRadius, -topDepth, feature.height], [topRadius, -topDepth, feature.height], [topRadius, topDepth, feature.height], [-topRadius, topDepth, feature.height],
      ], [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
    }
    return polyhedronSolid(brep, [
      [-halfWidth, -halfDepth, 0], [halfWidth, -halfDepth, 0], [halfWidth, halfDepth, 0], [-halfWidth, halfDepth, 0], [0, 0, feature.height],
    ], [[0, 3, 2, 1], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]);
  }
  if (feature.primitive === "wedge") {
    return polyhedronSolid(brep, [
      [-halfWidth, -halfDepth, 0], [halfWidth, -halfDepth, 0], [halfWidth, halfDepth, 0], [-halfWidth, halfDepth, 0],
      [-halfWidth, -halfDepth, feature.height], [-halfWidth, halfDepth, feature.height],
    ], [[0, 3, 2, 1], [0, 1, 4], [3, 5, 2], [0, 4, 5, 3], [1, 2, 5, 4]]);
  }
  return polyhedronSolid(brep, [
    [-halfWidth, -halfDepth, 0], [halfWidth, -halfDepth, 0], [-halfWidth, halfDepth, 0], [halfWidth, halfDepth, 0],
    [0, -halfDepth, feature.height], [0, halfDepth, feature.height],
  ], [[0, 2, 3, 1], [0, 1, 4], [2, 5, 3], [0, 4, 5, 2], [1, 3, 5, 4]]);
}

function roundRoofSolid(brep: Brep, feature: PrimitiveFeature): AnySolid {
  const unitCylinder = brep.cylinder(1, feature.depth, { axis: [0, 1, 0], at: [0, -feature.depth / 2, 0] });
  const ellipticalCylinder = brep.unwrap(brep.applyMatrix(unitCylinder, {
    linear: [feature.width / 2, 0, 0, 0, 1, 0, 0, 0, feature.height],
    translation: [0, 0, 0],
  })) as AnySolid;
  const clip = brep.box(feature.width + 2, feature.depth + 2, feature.height + 1, { centered: true, at: [0, 0, (feature.height + 1) / 2] });
  return refinedBooleanSolid(brep, brep.intersect(ellipticalCylinder, clip));
}

function polygonPrismSolid(brep: Brep, feature: PrimitiveFeature): AnySolid {
  const sides = Math.min(32, Math.max(3, Math.round(feature.sides ?? 6)));
  const radius = feature.width / 2;
  const points = Array.from({ length: sides }, (_, index) => {
    const angle = index / sides * Math.PI * 2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius, 0] as [number, number, number];
  });
  const face = brep.unwrap(brep.polygon(points));
  return brep.unwrap(brep.extrude(face, feature.height)) as AnySolid;
}

function educationalGearSolid(brep: Brep, feature: PrimitiveFeature): AnySolid {
  const outerRadius = feature.width / 2;
  const toothDepth = feature.toothDepth ?? 2.5;
  const rootRadius = outerRadius - toothDepth;
  // Extrude the same continuous toothed outline that the viewport displays.
  // Independent boxes fused to a cylinder produced a different tooth shape
  // and could leave disconnected teeth when their overlap was insufficient.
  const face = brep.unwrap(brep.polygon(gearOutlinePoints(feature.width, feature.depth, toothDepth, feature.teeth ?? 12)));
  let gear = brep.unwrap(brep.extrude(face, feature.height)) as AnySolid;
  const boreRadius = Math.min(rootRadius - 0.1, Math.max(0, feature.boreRadius ?? 3));
  if (boreRadius > 0) {
    const bore = brep.cylinder(boreRadius, feature.height + 2, { at: [0, 0, -1] });
    gear = refinedBooleanSolid(brep, brep.cut(gear, bore));
  }
  return gear;
}

function solidFromPrimitive(brep: Brep, feature: PrimitiveFeature): AnySolid {
  if (feature.width <= 0 || feature.depth <= 0 || feature.height <= 0) {
    throw new Error(`${feature.name}: all dimensions must be greater than zero.`);
  }
  if ((feature.primitive === "cone" || feature.primitive === "pyramid") && (!Number.isFinite(feature.topRadius ?? 0) || (feature.topRadius ?? 0) < 0)) {
    throw new Error(`${feature.name}: top radius cannot be negative.`);
  }
  if (feature.primitive === "tube" && ((feature.innerRadius ?? 0) <= 0 || (feature.innerRadius ?? 0) >= feature.width / 2)) {
    throw new Error(`${feature.name}: inner radius must be greater than zero and smaller than outer radius.`);
  }
  if (feature.primitive === "torus" && ((feature.tubeRadius ?? 0) <= 0 || (feature.majorRadius ?? 0) <= (feature.tubeRadius ?? 0))) {
    throw new Error(`${feature.name}: major radius must be greater than tube radius.`);
  }
  if (feature.primitive === "gear" && ((feature.toothDepth ?? 0) <= 0 || (feature.toothDepth ?? 0) >= feature.width / 2 || (feature.boreRadius ?? 0) >= feature.width / 2 - (feature.toothDepth ?? 0))) {
    throw new Error(`${feature.name}: tooth depth and bore radius do not fit within the outer radius.`);
  }
  let solid: AnySolid;
  if (feature.primitive === "platonic") {
    const mesh = platonicPolyhedron(feature.platonicType ?? "tetrahedron", feature.width);
    solid = polyhedronSolid(brep, mesh.vertices, mesh.faces);
  } else if (feature.primitive === "roundedBox") {
    const cornerRadius = feature.cornerRadius ?? 3;
    if (cornerRadius <= 0 || cornerRadius >= Math.min(feature.width, feature.depth) / 2) throw new Error(`${feature.name}: radius must be smaller than half the width and depth.`);
    solid = brep.sketchRoundedRectangle(feature.width, feature.depth, cornerRadius).extrude(feature.height) as AnySolid;
  } else if (feature.primitive === "cone") {
    solid = brep.cone(feature.width / 2, feature.topRadius ?? 0, feature.height, { at: [0, 0, 0] });
  } else if (feature.primitive === "tube") {
    const rx = feature.width / 2, ry = feature.ellipsoidal ? feature.depth / 2 : rx;
    const innerRadius = feature.innerRadius ?? 0;
    if (Math.abs(rx - ry) > 1e-8) {
      const thickness = rx - innerRadius;
      if (thickness >= tubeMinimumCurvatureRadius(rx, ry)) throw new Error(uiText("tube.invalidThickness"));
      solid = ellipticalTubeSolid(brep, rx, ry, feature.height, thickness);
    } else {
      const outer = brep.cylinder(rx, feature.height, { at: [0, 0, 0] });
      const inner = brep.cylinder(innerRadius, feature.height + 2, { at: [0, 0, -1] });
      solid = refinedBooleanSolid(brep, brep.cut(outer, inner));
    }
  } else if (feature.primitive === "halfSphere") {
    const ellipsoid = brep.ellipsoid(feature.width / 2, feature.depth / 2, feature.height, { at: [0, 0, 0] });
    const clip = brep.box(feature.width + 2, feature.depth + 2, feature.height + 1, { centered: true, at: [0, 0, (feature.height + 1) / 2] });
    solid = refinedBooleanSolid(brep, brep.intersect(ellipsoid, clip));
  } else if (feature.primitive === "torus") {
    const tubeRadius = feature.tubeRadius ?? 4;
    const angle = torusSweepAngle(feature.angle);
    const radius2 = feature.ellipsoidal ? feature.tubeRadius2 ?? tubeRadius : tubeRadius;
    if (angle === 360 && radius2 === tubeRadius) solid = brep.torus(feature.majorRadius ?? 12, tubeRadius, { at: [0, 0, 0] });
    else {
      const profile = circleProfileFace(brep, { shape: "circle", diameter: tubeRadius * 2, elliptical: radius2 !== tubeRadius, radius2 });
      const upright = brep.rotate(profile, 90, { axis: [1, 0, 0] });
      const face = brep.translate(upright, [feature.majorRadius ?? 12, 0, 0]);
      solid = brep.unwrap(brep.revolve(face as Parameters<Brep["revolve"]>[0], { axis: [0, 0, 1], at: [0, 0, 0], angle: angle * Math.PI / 180 })) as AnySolid;
    }
  } else if (feature.primitive === "pyramid" || feature.primitive === "wedge" || feature.primitive === "roof") {
    solid = angularPrimitiveSolid(brep, feature);
  } else if (feature.primitive === "roundRoof") {
    solid = roundRoofSolid(brep, feature);
  } else if (feature.primitive === "polygon") {
    solid = polygonPrismSolid(brep, feature);
  } else if (feature.primitive === "gear") {
    solid = educationalGearSolid(brep, feature);
  } else if (feature.primitive === "sphere") {
    solid = brep.ellipsoid(feature.width / 2, feature.depth / 2, feature.height / 2, { at: [0, 0, 0] });
  } else {
    throw new Error(`${feature.name}: primitive shape is not implemented.`);
  }
  return applyOperationTransform(brep, solid, feature.transform);
}

async function solidFromImportedStep(brep: Brep, feature: Extract<ParametricDocument["features"][number], { kind: "importedStep" }>): Promise<AnySolid> {
  const imported = await brep.importSTEP(new Blob([feature.stepText]));
  if (!imported.ok) throw new Error(`${feature.name}: STEP B-Rep could not be rebuilt (${String(imported.error.message ?? imported.error)}).`);
  if (brep.mesh(imported.value).vertices.length < 9) throw new Error(`${feature.name}: STEP file does not contain solid geometry.`);
  return imported.value as unknown as AnySolid;
}

function applyBooleanOperation(
  brep: Brep,
  current: AnySolid | null,
  tool: AnySolid,
  feature: Pick<ExtrudeFeature | PrimitiveFeature, "name" | "operation">,
) {
  if (!current) {
    if (feature.operation !== "add") throw new Error(`${feature.name}: the first operation in an object must use Add mode.`);
    return tool;
  }
  if (feature.operation === "add") return refinedBooleanSolid(brep, brep.fuse(current, tool));
  if (feature.operation === "cut") return refinedBooleanSolid(brep, brep.cut(current, tool));
  return refinedBooleanSolid(brep, brep.intersect(current, tool));
}

function applyObjectTransform<T extends RenderableShape>(brep: Brep, solid: T, object?: ParametricObject): T {
  if (!object) return solid;
  const { position, rotation, scale } = object.transform;
  if (scale.x !== 1 || scale.y !== 1 || scale.z !== 1) {
    solid = brep.unwrap(brep.applyMatrix(solid, {
      linear: [scale.x, 0, 0, 0, scale.y, 0, 0, 0, scale.z],
      translation: [0, 0, 0],
    })) as T;
  }
  if (rotation.x) solid = brep.rotate(solid, rotation.x, { axis: [1, 0, 0] }) as T;
  if (rotation.y) solid = brep.rotate(solid, rotation.y, { axis: [0, 1, 0] }) as T;
  if (rotation.z) solid = brep.rotate(solid, rotation.z, { axis: [0, 0, 1] }) as T;
  if (position.x || position.y || position.z) solid = brep.translate(solid, [position.x, position.y, position.z]) as T;
  return solid;
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function combinedObjectShape(brep: Brep, solids: Map<string, AnySolid>): RenderableShape | null {
  const values = [...solids.values()];
  if (values.length === 0) return null;
  if (values.length === 1) return values[0];
  return brep.compound(values);
}

export function parametricObjectRenderId(objectId: string) {
  return `object:${objectId}`;
}

function worldObjectSolids(brep: Brep, solids: Map<string, AnySolid>, objects: Map<string, ParametricObject>, visibleOnly = false) {
  return new Map([...solids]
    .filter(([objectId]) => !visibleOnly || objects.get(objectId)?.visible !== false)
    .map(([objectId, solid]) => [objectId, applyObjectTransform(brep, solid, objects.get(objectId))]));
}

type Direction3 = [number, number, number];

function rotateDirection(direction: Direction3, rotation: { x: number; y: number; z: number }): Direction3 {
  let [x, y, z] = direction;
  for (const [angle, axis] of [[rotation.x, "x"], [rotation.y, "y"], [rotation.z, "z"]] as const) {
    if (!angle) continue;
    const radians = angle * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    if (axis === "x") [y, z] = [y * cosine - z * sine, y * sine + z * cosine];
    if (axis === "y") [x, z] = [x * cosine + z * sine, -x * sine + z * cosine];
    if (axis === "z") [x, y] = [x * cosine - y * sine, x * sine + y * cosine];
  }
  return [x, y, z];
}

function isTextOnlySketch(sketch: SketchFeature) {
  if (sketch.profile.shape !== "drawn") return false;
  const profile = sketch.profile.geometry;
  if (profile.generator?.kind === "text") return true;
  const contourSegments = profile.segments.filter((segment) => !segment.construction);
  return contourSegments.length > 0 && contourSegments.every((segment) => Boolean(segment.generatedTextId));
}

function textExtrusionDirections(document: ParametricDocument, objectId: string, object?: ParametricObject) {
  const sketches = new Map(document.features.filter((feature): feature is SketchFeature => feature.kind === "sketch").map((sketch) => [sketch.id, sketch]));
  const directions: Direction3[] = [];
  let containsOtherSolidGeometry = false;
  for (const feature of document.features.filter((candidate) => !candidate.suppressed && candidate.objectId === objectId)) {
    if (feature.kind === "extrude") {
      const sketch = sketches.get(feature.sketchId);
      if (feature.pathSketchId || feature.endSketchId || !sketch || !isTextOnlySketch(sketch)) {
        containsOtherSolidGeometry = true;
        continue;
      }
      let direction = rotateDirection([0, 0, 1], sketch.rotation);
      direction = rotateDirection(direction, feature.transform.rotation);
      if (object) {
        direction = [direction[0] * object.transform.scale.x, direction[1] * object.transform.scale.y, direction[2] * object.transform.scale.z];
        direction = rotateDirection(direction, object.transform.rotation);
      }
      const length = Math.hypot(...direction) || 1;
      directions.push([direction[0] / length, direction[1] / length, direction[2] / length]);
      continue;
    }
    if (feature.kind === "primitive" || feature.kind === "importedStep" || feature.kind === "faceExtrude" || feature.kind === "revolve" || feature.kind === "objectBoolean") containsOtherSolidGeometry = true;
  }
  return containsOtherSolidGeometry ? [] : directions;
}

function objectRenderMetadata(document: ParametricDocument, objectId: string, objects: Map<string, ParametricObject>): Omit<ParametricObjectRenderRecord, "mesh"> {
  const object = objects.get(objectId);
  return {
    objectId,
    renderId: parametricObjectRenderId(objectId),
    geometryFingerprint: parametricObjectGeometryFingerprint(document, objectId),
    color: object?.color ?? "#d41721",
    worldTransform: structuredClone(object?.transform ?? {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    }),
  };
}

type MeshShapeOptions = { tolerance: number; angularTolerance: number };

export type StlTessellationQuality = "low" | "medium" | "high" | "veryHigh";

const STL_TESSELLATION: Record<StlTessellationQuality, MeshShapeOptions> = {
  low: { tolerance: 0.4, angularTolerance: 0.5 },
  medium: { tolerance: 0.15, angularTolerance: 0.25 },
  high: { tolerance: 0.06, angularTolerance: 0.12 },
  veryHigh: { tolerance: 0.02, angularTolerance: 0.05 },
};

function objectRenderRecords(brep: Brep, document: ParametricDocument, worldSolids: Map<string, AnySolid>, objects: Map<string, ParametricObject>, omittedObjectIds: Set<string>, meshOptions?: MeshShapeOptions): ParametricObjectRenderRecord[] {
  return [...worldSolids]
    .filter(([objectId]) => !omittedObjectIds.has(objectId))
    .map(([objectId, solid]) => {
      const object = objects.get(objectId);
      return {
        ...objectRenderMetadata(document, objectId, objects),
        mesh: meshShape(brep, solid, textExtrusionDirections(document, objectId, object), meshOptions),
      };
    });
}

function buildRenderOutput(brep: Brep, document: ParametricDocument, solids: Map<string, AnySolid>, objects: Map<string, ParametricObject>, reusedObjectIds: Set<string>, incrementalRender: boolean, meshOptions?: MeshShapeOptions, includeCombinedMesh = true, renderMeshes = true, outputObjectIds?: ReadonlySet<string>) {
  if (!renderMeshes) return { mesh: null, objectRecords: [] };
  // Filter only the output, after reconstructing the complete dependency graph.
  // Unselected bodies need neither world-space copies nor tessellation.
  const outputSolids = outputObjectIds === undefined ? solids : new Map([...solids].filter(([id]) => outputObjectIds.has(id)));
  const worldSolids = worldObjectSolids(brep, outputSolids, objects);
  const combined = incrementalRender || !includeCombinedMesh ? null : combinedObjectShape(brep, worldSolids);
  return {
    mesh: combined ? meshShape(brep, combined, [], meshOptions) : null,
    objectRecords: objectRenderRecords(brep, document, worldSolids, objects, incrementalRender ? reusedObjectIds : new Set(), meshOptions),
    renderDelta: incrementalRender ? {
      reusedObjectIds: [...reusedObjectIds].filter((objectId) => worldSolids.has(objectId)),
      activeObjects: [...worldSolids.keys()].map((objectId) => objectRenderMetadata(document, objectId, objects)),
    } : undefined,
  };
}

function topologyReferenceSpace(document: ParametricDocument, objectId?: string) {
  const object = document.objects.find((candidate) => candidate.id === objectId);
  const rotateInverse = (value: [number, number, number]) => {
    let [x, y, z] = value;
    if (object) for (const [angle, axis] of [[-object.transform.rotation.z, "z"], [-object.transform.rotation.y, "y"], [-object.transform.rotation.x, "x"]] as const) {
      const radians = angle * Math.PI / 180;
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      if (axis === "z") [x, y] = [x * cosine - y * sine, x * sine + y * cosine];
      if (axis === "y") [x, z] = [x * cosine + z * sine, -x * sine + z * cosine];
      if (axis === "x") [y, z] = [y * cosine - z * sine, y * sine + z * cosine];
    }
    return [x, y, z] as [number, number, number];
  };
  const averageScale = object ? (Math.abs(object.transform.scale.x) + Math.abs(object.transform.scale.y) + Math.abs(object.transform.scale.z)) / 3 : 1;
  return {
    point: (point: [number, number, number]) => {
      const translated: [number, number, number] = object ? [point[0] - object.transform.position.x, point[1] - object.transform.position.y, point[2] - object.transform.position.z] : point;
      const rotated = rotateInverse(translated);
      return object ? [rotated[0] / object.transform.scale.x, rotated[1] / object.transform.scale.y, rotated[2] / object.transform.scale.z] as [number, number, number] : rotated;
    },
    direction: (direction: [number, number, number]) => {
      const rotated = rotateInverse(direction);
      const length = Math.hypot(rotated[0], rotated[1], rotated[2]) || 1;
      return [rotated[0] / length, rotated[1] / length, rotated[2] / length] as [number, number, number];
    },
    lengthScale: Math.max(0.0001, averageScale),
    areaScale: Math.max(0.0001, averageScale * averageScale),
  };
}

function resolveStoredFace(brep: Brep, document: ParametricDocument, current: AnySolid, stored: ParametricTopologyReference, featureName: string) {
  if (stored.reference.hint.entityType !== "face") throw new Error(`${featureName}: reference is not a face.`);
  const candidates = brep.getFaces(current);
  const hint = stored.reference.hint;
  const space = topologyReferenceSpace(document, stored.objectId);
  // Object placement does not alter the local B-Rep identity. Prefer the
  // stable topology id before comparing world-space geometric hints, which
  // may legitimately move when the containing object is transformed.
  let face = hint.topologyId === undefined
    ? undefined
    : candidates.find((candidate) => brep.getHashCode(candidate) === hint.topologyId) as Face | undefined;
  if (!face && hint.centroid && hint.area !== undefined) {
    const targetCenter = space.point(hint.centroid);
    const targetArea = hint.area / space.areaScale;
    const targetNormal = hint.normal ? space.direction(hint.normal) : null;
    const nearest = candidates.map((candidate) => {
      const center = brep.faceCenter(candidate as Parameters<Brep["faceCenter"]>[0]);
      const area = brep.unwrapOr(brep.measureArea(candidate), targetArea);
      const centerDistance = Math.hypot(center[0] - targetCenter[0], center[1] - targetCenter[1], center[2] - targetCenter[2]) / Math.max(1, Math.sqrt(Math.abs(targetArea)));
      const areaDifference = Math.abs(area - targetArea) / Math.max(1, Math.abs(targetArea));
      const normalDifference = targetNormal ? (() => { const normal = brep.normalAt(candidate as Parameters<Brep["normalAt"]>[0]); return 1 - Math.abs(normal[0] * targetNormal[0] + normal[1] * targetNormal[1] + normal[2] * targetNormal[2]); })() : 0;
      return { candidate, score: centerDistance + areaDifference + normalDifference };
    }).sort((a, b) => a.score - b.score)[0];
    if (nearest && nearest.score <= 0.5) face = nearest.candidate as Face;
  }
  if (face) return face;
  const resolution = brep.resolveRefIn(stored.reference as Parameters<Brep["resolveRefIn"]>[0], current);
  if (!resolution.ok) throw new Error(`${featureName}: face could not be recovered (${resolution.reason}).`);
  return resolution.entity as Face;
}

function resolveStoredEdge(brep: Brep, document: ParametricDocument, current: AnySolid, stored: ParametricTopologyReference, featureName: string) {
  if (stored.reference.hint.entityType !== "edge") throw new Error(`${featureName}: reference is not an edge.`);
  const candidates = brep.getEdges(current) as Edge[];
  const hint = stored.reference.hint;
  const space = topologyReferenceSpace(document, stored.objectId);
  let edge = hint.topologyId === undefined
    ? undefined
    : candidates.find((candidate) => brep.getHashCode(candidate) === hint.topologyId);
  if (!edge && hint.midpoint) {
    const target = space.point(hint.midpoint);
    const targetLength = hint.length === undefined ? 1 : hint.length / space.lengthScale;
    const nearest = candidates.map((candidate) => {
      const midpoint = brep.curvePointAt(candidate, 0.5);
      const length = brep.unwrapOr(brep.measureLength(candidate), targetLength);
      return { candidate, score: (Math.hypot(midpoint[0] - target[0], midpoint[1] - target[1], midpoint[2] - target[2]) + Math.abs(length - targetLength)) / Math.max(1, targetLength) };
    }).sort((a, b) => a.score - b.score)[0];
    if (nearest && nearest.score <= 0.35) edge = nearest.candidate;
  }
  if (edge) return edge;
  const resolution = brep.resolveRefIn(stored.reference as Parameters<Brep["resolveRefIn"]>[0], current);
  if (!resolution.ok) throw new Error(`${featureName}: edge could not be recovered (${resolution.reason}).`);
  return resolution.entity as Edge;
}

function applyFilletFeature(brep: Brep, document: ParametricDocument, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "fillet" }>) {
  const selectionReferenceIds = feature.selectionReferenceIds ?? feature.edgeReferenceIds ?? [];
  if (selectionReferenceIds.length) {
    const edges: Edge[] = [];
    for (const referenceId of selectionReferenceIds) {
      const stored = document.topologyReferences.find((reference) => reference.id === referenceId);
      if (!stored) throw new Error(`${feature.name}: selection no longer exists.`);
      if (stored.reference.hint.entityType === "face") {
        const face = resolveStoredFace(brep, document, current, stored, feature.name);
        edges.push(...brep.getEdges(face) as Edge[]);
        continue;
      }
      edges.push(resolveStoredEdge(brep, document, current, stored, feature.name));
    }
    const uniqueEdges = [...new Map(edges.map((edge) => [brep.getHashCode(edge), edge])).values()];
    return resultValue<AnySolid>(brep, feature.treatment === "chamfer" ? brep.chamfer(current, uniqueEdges, feature.radius) : brep.fillet(current, uniqueEdges, feature.radius));
  }
  const selection = feature.edges === "vertical" ? brep.edgeFinder().inDirection("Z") : undefined;
  return resultValue<AnySolid>(brep, feature.treatment === "chamfer"
    ? selection ? brep.chamfer(current, selection, feature.radius) : brep.chamfer(current, feature.radius)
    : selection ? brep.fillet(current, selection, feature.radius) : brep.fillet(current, feature.radius));
}

function applyFaceExtrudeFeature(brep: Brep, document: ParametricDocument, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "faceExtrude" }>, onTool?: (tool: AnySolid) => void) {
  const stored = document.topologyReferences.find((reference) => reference.id === feature.faceReferenceId);
  if (!stored || stored.reference.hint.entityType !== "face") throw new Error(`${feature.name}: selected face no longer exists.`);
  const face = resolveStoredFace(brep, document, current, stored, feature.name);
  const normal = stored.reference.hint.normal ?? [0, 0, 1];
  const object = document.objects.find((candidate) => candidate.id === feature.objectId);
  let [x, y, z] = normal;
  if (object) {
    for (const [angle, axis] of [[-object.transform.rotation.z, "z"], [-object.transform.rotation.y, "y"], [-object.transform.rotation.x, "x"]] as const) {
      const radians = angle * Math.PI / 180;
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      if (axis === "z") [x, y] = [x * cosine - y * sine, x * sine + y * cosine];
      if (axis === "y") [x, z] = [x * cosine + z * sine, -x * sine + z * cosine];
      if (axis === "x") [y, z] = [y * cosine - z * sine, y * sine + z * cosine];
    }
  }
  const length = Math.hypot(x, y, z) || 1;
  const sign = feature.operation === "cut" ? -1 : 1;
  const vector: [number, number, number] = [x / length * feature.distance * sign, y / length * feature.distance * sign, z / length * feature.distance * sign];
  const tool = feature.taperAngle ? taperedFaceExtrusion(brep, face, vector, feature.taperAngle)
    : brep.unwrap(brep.extrude(face as Parameters<Brep["extrude"]>[0], vector)) as AnySolid;
  onTool?.(tool);
  return feature.operation === "cut" ? refinedBooleanSolid(brep, brep.cut(current, tool)) : refinedBooleanSolid(brep, brep.fuse(current, tool));
}

function applyShellFeature(brep: Brep, document: ParametricDocument, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "shell" }>) {
  const faces = feature.faceReferenceIds.map((referenceId) => {
    const stored = document.topologyReferences.find((reference) => reference.id === referenceId);
    if (!stored || stored.reference.hint.entityType !== "face") throw new Error(`${feature.name}: an open face no longer exists.`);
    return resolveStoredFace(brep, document, current, stored, feature.name);
  });
  if (faces.length === 0) throw new Error(`${feature.name}: select at least one face to open.`);
  return resultValue<AnySolid>(brep, shellWithCorners(brep, current, faces as Parameters<Brep["shell"]>[1], feature.thickness, feature.cornerType));
}

function sketchRevolveAxis(sketch: SketchFeature, segmentId: string, featureName: string) {
  if (sketch.profile.shape !== "drawn") throw new Error(`${featureName}: the selected sketch does not contain editable edges.`);
  const segment = sketch.profile.geometry.segments.find((candidate) => candidate.id === segmentId);
  const start = segment ? sketch.profile.geometry.points.find((point) => point.id === segment.startId) : null;
  const end = segment ? sketch.profile.geometry.points.find((point) => point.id === segment.endId) : null;
  const straight = segment && (segment.kind === "line" || (!segment.kind && !start?.handleOut && !end?.handleIn));
  if (!straight || !start || !end) throw new Error(`${featureName}: the sketch axis must be a straight edge.`);
  const localDirection: Direction3 = [end.x - start.x, end.z - start.z, 0];
  if (Math.hypot(...localDirection) < 1e-8) throw new Error(`${featureName}: the sketch axis has zero length.`);
  const rotatedPoint = rotateDirection([start.x, start.z, 0], sketch.rotation);
  const direction = rotateDirection(localDirection, sketch.rotation);
  const length = Math.hypot(...direction) || 1;
  return {
    at: [rotatedPoint[0] + sketch.x, rotatedPoint[1] + sketch.y, rotatedPoint[2] + sketch.offset] as [number, number, number],
    axis: [direction[0] / length, direction[1] / length, direction[2] / length] as [number, number, number],
  };
}

function applyRevolveFeature(brep: Brep, document: ParametricDocument, current: AnySolid | null, feature: Extract<ParametricDocument["features"][number], { kind: "revolve" }>) {
  let sourceSketch: SketchFeature | null = null;
  let faces: Face[];
  if (feature.source === "sketch") {
    const sketch = document.features.find((candidate): candidate is SketchFeature => candidate.kind === "sketch" && candidate.id === feature.sketchId);
    if (!sketch) throw new Error(`${feature.name}: selected sketch no longer exists.`);
    sourceSketch = sketch;
    faces = facesFromSketch(brep, sketch);
  } else {
    if (!current) throw new Error(`${feature.name}: a face-based revolve requires an existing solid.`);
    const stored = document.topologyReferences.find((reference) => reference.id === feature.faceReferenceId);
    if (!stored || stored.reference.hint.entityType !== "face") throw new Error(`${feature.name}: selected face no longer exists.`);
    faces = [resolveStoredFace(brep, document, current, stored, feature.name)];
  }
  let axis: [number, number, number] = feature.axis === "x" ? [1, 0, 0] : feature.axis === "y" ? [0, 1, 0] : [0, 0, 1];
  let at: [number, number, number] = [0, 0, 0];
  if (feature.axis === "edge") {
    if (sourceSketch && feature.sketchAxisSegmentId) {
      ({ axis, at } = sketchRevolveAxis(sourceSketch, feature.sketchAxisSegmentId, feature.name));
    } else {
      if (!current) throw new Error(`${feature.name}: selected axis no longer exists.`);
      const axisReference = document.topologyReferences.find((reference) => reference.id === feature.axisReferenceId);
      if (!axisReference || axisReference.reference.hint.entityType !== "edge" || !axisReference.reference.hint.midpoint || !axisReference.reference.hint.direction) throw new Error(`${feature.name}: selected axis no longer exists.`);
      resolveStoredEdge(brep, document, current, axisReference, feature.name);
      const space = topologyReferenceSpace(document, axisReference.objectId);
      at = space.point(axisReference.reference.hint.midpoint);
      axis = space.direction(axisReference.reference.hint.direction);
    }
  }
  const tool = combineProfileSolids(brep, faces.map((face) => brep.unwrap(brep.revolve(face as Parameters<Brep["revolve"]>[0], { axis, at, angle: feature.angle * Math.PI / 180 })) as AnySolid));
  return applyBooleanOperation(brep, current, tool, feature);
}

function applyMirrorFeature(brep: Brep, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "mirror" }>) {
  const fallbackNormal: [number, number, number] = feature.axis === "x" ? [1, 0, 0] : feature.axis === "y" ? [0, 1, 0] : [0, 0, 1];
  const customNormal = feature.planeNormal;
  const normalLength = customNormal ? Math.hypot(customNormal.x, customNormal.y, customNormal.z) : 0;
  const normal: [number, number, number] = customNormal && normalLength > 1e-8
    ? [customNormal.x / normalLength, customNormal.y / normalLength, customNormal.z / normalLength]
    : fallbackNormal;
  const origin = feature.planeOrigin ?? { x: 0, y: 0, z: 0 };
  const shifted = origin.x || origin.y || origin.z ? brep.translate(current, [-origin.x, -origin.y, -origin.z]) as AnySolid : current;
  let mirrored = brep.mirror(shifted, { normal }) as AnySolid;
  if (origin.x || origin.y || origin.z) mirrored = brep.translate(mirrored, [origin.x, origin.y, origin.z]) as AnySolid;
  return feature.duplicate ? refinedBooleanSolid(brep, brep.fuse(current, mirrored)) : mirrored;
}

function applyLinearPatternFeature(brep: Brep, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "linearPattern" }>, sourceState?: OperationSolidState) {
  let result = current;
  if (feature.source === "feature" && !sourceState) throw new Error(`${feature.name}: source operation is no longer available.`);
  const added = feature.source === "body"
    ? current
    : sourceState!.added !== undefined
      ? sourceState!.added
      : sourceState!.before
        ? resultValue<AnySolid>(brep, brep.cut(sourceState!.after, sourceState!.before))
        : sourceState!.after;
  const removed = feature.source === "feature"
    ? sourceState!.removed !== undefined
      ? sourceState!.removed
      : sourceState!.before
        ? resultValue<AnySolid>(brep, brep.cut(sourceState!.before, sourceState!.after))
        : null
    : null;
  for (let index = 1; index < feature.count; index += 1) {
    const distance = feature.spacing * index;
    const offset: [number, number, number] = feature.axis === "x" ? [distance, 0, 0] : feature.axis === "y" ? [0, distance, 0] : [0, 0, distance];
    if (added && !brep.isEmpty(added)) result = refinedBooleanSolid(brep, brep.fuse(result, brep.translate(added, offset) as AnySolid));
    if (removed && !brep.isEmpty(removed)) result = refinedBooleanSolid(brep, brep.cut(result, brep.translate(removed, offset) as AnySolid));
  }
  return result;
}

function applyPolarPatternFeature(brep: Brep, current: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "polarPattern" }>, sourceState?: OperationSolidState) {
  let result = current;
  if (feature.source === "feature" && !sourceState) throw new Error(`${feature.name}: source operation is no longer available.`);
  const added = feature.source === "body"
    ? current
    : sourceState!.added !== undefined
      ? sourceState!.added
      : sourceState!.before
        ? resultValue<AnySolid>(brep, brep.cut(sourceState!.after, sourceState!.before))
        : sourceState!.after;
  const removed = feature.source === "feature"
    ? sourceState!.removed !== undefined
      ? sourceState!.removed
      : sourceState!.before
        ? resultValue<AnySolid>(brep, brep.cut(sourceState!.before, sourceState!.after))
        : null
    : null;
  const closesCircle = feature.equalSpacing && Math.abs(feature.angle) >= 359.999;
  const angleStep = feature.equalSpacing ? feature.angle / (closesCircle ? feature.count : feature.count - 1) : feature.angle;
  const axis: [number, number, number] = feature.axis === "x" ? [1, 0, 0] : feature.axis === "y" ? [0, 1, 0] : [0, 0, 1];
  const center = feature.center ?? { x: 0, y: 0, z: 0 };
  const at: [number, number, number] = [center.x, center.y, center.z];
  for (let index = 1; index < feature.count; index += 1) {
    const angle = angleStep * index;
    if (added && !brep.isEmpty(added)) result = refinedBooleanSolid(brep, brep.fuse(result, brep.rotate(added, angle, { axis, at }) as AnySolid));
    if (removed && !brep.isEmpty(removed)) result = refinedBooleanSolid(brep, brep.cut(result, brep.rotate(removed, angle, { axis, at }) as AnySolid));
  }
  return result;
}

function solidInTargetObjectSpace(brep: Brep, solid: AnySolid, source: ParametricObject, target: ParametricObject) {
  const relative = parametricTransformMatrix(target.transform).invert().multiply(parametricTransformMatrix(source.transform));
  const elements = relative.elements;
  // Reuse the tool when both objects share coordinates, avoiding a redundant
  // native identity transform of cached geometry during repeated rebuilds.
  if (elements.every((value, index) => Math.abs(value - (index % 5 === 0 ? 1 : 0)) < 1e-12)) return solid;
  return brep.unwrap(brep.applyMatrix(solid, {
    linear: [elements[0], elements[4], elements[8], elements[1], elements[5], elements[9], elements[2], elements[6], elements[10]],
    translation: [elements[12], elements[13], elements[14]],
  })) as AnySolid;
}

function applyObjectBooleanFeature(brep: Brep, current: AnySolid, source: AnySolid, feature: Extract<ParametricDocument["features"][number], { kind: "objectBoolean" }>) {
  if (feature.operation === "add") return refinedBooleanSolid(brep, brep.fuse(current, source));
  if (feature.operation === "cut") return refinedBooleanSolid(brep, brep.cut(current, source));
  return refinedBooleanSolid(brep, brep.intersect(current, source));
}

async function buildParametricModelInternal(document: ParametricDocument, contextFeatureId: string | null, stopAtContext: boolean, incrementalRender = false, meshOptions?: MeshShapeOptions, includeCombinedMesh = true, renderMeshes = true, outputObjectIds?: ReadonlySet<string>, onProgress?: (progress: ParametricBuildProgress) => void): Promise<BuildResult> {
  const startedAt = performance.now();
  const total = document.features.filter((feature) => !feature.suppressed).length + 2;
  const reportProgress = (completed: number, stage: ParametricBuildProgress["stage"]) => onProgress?.({ completed, total, stage, elapsedMs: performance.now() - startedAt });
  reportProgress(0, "initializing");
  const brep = await loadBrepWithOcct();
  reportProgress(1, "operations");
  const sketches = new Map(document.features.filter((feature): feature is SketchFeature => feature.kind === "sketch" && !feature.suppressed).map((feature) => [feature.id, feature]));
  const objects = new Map(document.objects.map((object) => [object.id, object]));
  const completedFeatureIds: string[] = [];
  const markFeatureCompleted = (id: string) => {
    completedFeatureIds.push(id);
    reportProgress(completedFeatureIds.length + 1, "operations");
  };
  const solids = new Map<string, AnySolid>();
  const operationStates = new Map<string, OperationSolidState>();
  const featureSolidSnapshots = new Map<string, { objectId: string; solid: AnySolid }>();
  const prefixFingerprints = new Map<string, string>();
  const prefixFingerprint = (objectId: string, featureId: string) => {
    const cacheKey = `${objectId}:${featureId}`;
    const existing = prefixFingerprints.get(cacheKey);
    if (existing) return existing;
    const fingerprint = parametricObjectFeaturePrefixFingerprint(document, objectId, featureId);
    prefixFingerprints.set(cacheKey, fingerprint);
    return fingerprint;
  };
  let operationContext: BuildResult["operationContext"] = null;
  let activeFeatureId: string | null = null;
  let lastObjectId = "legacy";
  const reuseObjectCache = contextFeatureId === null && !stopAtContext;
  const reusableObjectIds = new Set<string>();
  const reusablePrefixFeatureIds = new Set<string>();
  let sortedFeatures: ParametricDocument["features"];
  try {
    sortedFeatures = topologicallySortedParametricFeatures(document);
  } catch (error) {
    return { ...buildRenderOutput(brep, document, solids, objects, reusableObjectIds, incrementalRender, meshOptions, includeCombinedMesh, renderMeshes, outputObjectIds), operationContext, completedFeatureIds, failedFeatureId: null, warning: errorMessage(error) };
  }
  const contextIndex = sortedFeatures.findIndex((feature) => feature.id === contextFeatureId);
  const prefixCache = stopAtContext ? cachedContextFeatureSolids : cachedFeatureSolids;
  const recordFeatureSolid = (featureId: string, objectId: string, solid: AnySolid) => {
    featureSolidSnapshots.set(featureId, { objectId, solid });
    if (stopAtContext) cachedContextFeatureSolids.set(featureId, {
      fingerprint: prefixFingerprint(objectId, featureId), objectId, solid, state: operationStates.get(featureId),
    });
  };
  if (stopAtContext) {
    const activeIds = new Set(document.features.map((feature) => feature.id));
    for (const id of cachedContextFeatureSolids.keys()) if (!activeIds.has(id)) cachedContextFeatureSolids.delete(id);
  }
  if (reuseObjectCache || (stopAtContext && contextIndex >= 0)) {
    for (const object of document.objects) {
      const cached = cachedObjectSolids.get(object.id);
      if (reuseObjectCache && cached?.fingerprint === parametricObjectGeometryFingerprint(document, object.id)) {
        solids.set(object.id, cached.solid);
        reusableObjectIds.add(object.id);
        continue;
      }
      // Never skip the selected operation: its before/after meshes and detail
      // must be produced even when its solid is already cached.
      const objectFeatures = (stopAtContext ? sortedFeatures.slice(0, contextIndex) : document.features).filter((feature) => feature.objectId === object.id && !feature.suppressed);
      for (let index = objectFeatures.length - 1; index >= 0; index -= 1) {
        const feature = objectFeatures[index];
        const featureCache = prefixCache.get(feature.id);
        if (!featureCache || featureCache.objectId !== object.id || featureCache.fingerprint !== prefixFingerprint(object.id, feature.id)) continue;
        solids.set(object.id, featureCache.solid);
        for (const prefixFeature of objectFeatures.slice(0, index + 1)) {
          reusablePrefixFeatureIds.add(prefixFeature.id);
          const cachedPrefix = prefixCache.get(prefixFeature.id);
          if (cachedPrefix?.fingerprint === prefixFingerprint(object.id, prefixFeature.id) && cachedPrefix.state) operationStates.set(prefixFeature.id, cachedPrefix.state);
        }
        break;
      }
    }
  }

  try {
    for (const feature of sortedFeatures) {
      if (feature.suppressed) continue;
      if (isEmptyTorus(feature)) { markFeatureCompleted(feature.id); continue; }
      activeFeatureId = feature.id;
      if (feature.objectId && reusableObjectIds.has(feature.objectId)) {
        if (feature.kind !== "sketch") lastObjectId = feature.objectId;
        markFeatureCompleted(feature.id);
        continue;
      }
      if (reusablePrefixFeatureIds.has(feature.id)) {
        if (feature.kind !== "sketch" && feature.objectId) lastObjectId = feature.objectId;
        markFeatureCompleted(feature.id);
        continue;
      }
      if (feature.kind === "sketch") {
        markFeatureCompleted(feature.id);
        continue;
      }
      if (feature.kind === "importedStep") {
        const objectId = feature.objectId ?? "legacy";
        if (solids.has(objectId)) throw new Error(`${feature.name}: imported STEP must be the first operation in the object.`);
        lastObjectId = objectId;
        const result = await solidFromImportedStep(brep, feature);
        solids.set(objectId, result);
        operationStates.set(feature.id, { before: null, after: result });
        recordFeatureSolid(feature.id, objectId, result);
        markFeatureCompleted(feature.id);
        if (feature.id === contextFeatureId) {
          operationContext = {
            featureId: feature.id,
            objectId,
            color: objects.get(objectId)?.color ?? "#d41721",
            mesh: meshShape(brep, applyObjectTransform(brep, result, objects.get(objectId))),
          };
          if (stopAtContext) return { mesh: null, objectRecords: [], operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
        }
        continue;
      }
      if (feature.kind === "extrude" || feature.kind === "primitive") {
        const sketch = feature.kind === "extrude" ? sketches.get(feature.sketchId) : null;
        if (feature.kind === "extrude" && !sketch) throw new Error(`${feature.name}: source sketch could not be found.`);
        if (feature.kind === "extrude" && !feature.endSketchId && !feature.pathSketchId && Math.abs(feature.distance) <= 1e-8) throw new Error(`${feature.name}: distance must not be zero.`);
        const objectId = feature.objectId ?? "legacy";
        lastObjectId = objectId;
        const current = solids.get(objectId) ?? null;
        if (feature.kind === "extrude" && feature.pathSketchId && normalizeSweepProgress(feature.pathProgress) === 0) {
          if (current) {
            operationStates.set(feature.id, { before: current, after: current, added: null, removed: null });
            recordFeatureSolid(feature.id, objectId, current);
          }
          markFeatureCompleted(feature.id);
          if (feature.id === contextFeatureId) {
            operationContext = current ? { featureId: feature.id, objectId, color: objects.get(objectId)?.color ?? "#d41721", mesh: meshShape(brep, applyObjectTransform(brep, current, objects.get(objectId))) } : null;
            if (stopAtContext) return { mesh: null, objectRecords: [], operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
          }
          continue;
        }
        const tool = feature.kind === "primitive" ? solidFromPrimitive(brep, feature) : solidFromSketch(brep, sketch!, feature, document, current);
        const result = applyBooleanOperation(brep, current, tool, feature);
        solids.set(objectId, result);
        operationStates.set(feature.id, {
          before: current,
          after: result,
          ...(feature.operation === "add" ? { added: tool, removed: null } : feature.operation === "cut" ? { added: null, removed: tool } : {}),
        });
        recordFeatureSolid(feature.id, objectId, result);
        markFeatureCompleted(feature.id);
        if (feature.id === contextFeatureId) {
          const selectedResult = solids.get(objectId);
          operationContext = selectedResult ? {
            featureId: feature.id,
            objectId,
            color: objects.get(objectId)?.color ?? "#d41721",
            mesh: meshShape(brep, applyObjectTransform(brep, selectedResult, objects.get(objectId))),
            extrusionBounds: feature.kind === "extrude" && !feature.endSketchId && !feature.pathSketchId
              ? brep.getBounds(applyObjectTransform(brep, tool, objects.get(objectId))) : undefined,
          } : null;
          if (stopAtContext) return { mesh: null, objectRecords: [], operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
        }
        continue;
      }
      const objectId = feature.objectId ?? lastObjectId;
      let current = solids.get(objectId) ?? null;
      if (!current && feature.kind === "revolve") {
        if (Math.abs(feature.angle) < 1 || Math.abs(feature.angle) > 360) throw new Error(`${feature.name}: angle must be between -360 and 360 degrees and cannot be zero.`);
        current = applyRevolveFeature(brep, document, null, feature);
        solids.set(objectId, current);
        operationStates.set(feature.id, { before: null, after: current });
        recordFeatureSolid(feature.id, objectId, current);
        markFeatureCompleted(feature.id);
        if (feature.id === contextFeatureId) {
          operationContext = {
            featureId: feature.id,
            objectId,
            color: objects.get(objectId)?.color ?? "#d41721",
            mesh: meshShape(brep, applyObjectTransform(brep, current, objects.get(objectId))),
          };
          if (stopAtContext) return { mesh: null, objectRecords: [], operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
        }
        continue;
      }
      if (!current) throw new Error(`${feature.name}: create a solid first.`);
      const previousSolid = current;
      const selectionMesh = feature.id === contextFeatureId ? meshShape(brep, applyObjectTransform(brep, current, objects.get(objectId))) : undefined;
      if (feature.kind === "hole") {
        if (feature.diameter <= 0) throw new Error(`${feature.name}: diameter must be greater than zero.`);
        const bounds = brep.getBounds(current);
        const baseZ = feature.termination === "through-all" ? bounds.zMin - 1 : bounds.zMax - feature.depth;
        const height = feature.termination === "through-all" ? bounds.zMax - bounds.zMin + 2 : feature.depth + 1;
        const cutter = brep.cylinder(feature.diameter / 2, Math.max(0.01, height), { at: [feature.x, feature.y, baseZ] });
        current = refinedBooleanSolid(brep, brep.cut(current, cutter));
        solids.set(objectId, current);
        operationStates.set(feature.id, { before: previousSolid, after: current, added: null, removed: cutter });
        recordFeatureSolid(feature.id, objectId, current);
        markFeatureCompleted(feature.id);
        continue;
      }
      let extrusionBounds: NonNullable<BuildResult["operationContext"]>["extrusionBounds"];
      if (feature.kind === "fillet") {
        if (feature.radius <= 0) throw new Error(`${feature.name}: radius must be greater than zero.`);
        current = applyFilletFeature(brep, document, current, feature);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "faceExtrude") {
        if (feature.distance <= 0) throw new Error(`${feature.name}: length must be greater than zero.`);
        current = applyFaceExtrudeFeature(brep, document, current, feature, feature.id === contextFeatureId ? (tool) => {
          extrusionBounds = brep.getBounds(applyObjectTransform(brep, tool, objects.get(objectId)));
        } : undefined);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "shell") {
        if (feature.thickness <= 0) throw new Error(`${feature.name}: thickness must be greater than zero.`);
        current = applyShellFeature(brep, document, current, feature);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "revolve") {
        if (Math.abs(feature.angle) < 1 || Math.abs(feature.angle) > 360) throw new Error(`${feature.name}: angle must be between -360 and 360 degrees and cannot be zero.`);
        current = applyRevolveFeature(brep, document, current, feature);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "mirror") {
        current = applyMirrorFeature(brep, current, feature);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "linearPattern") {
        if (feature.count < 2 || feature.count > 50) throw new Error(`${feature.name}: count must be between 2 and 50.`);
        if (Math.abs(feature.spacing) < 0.01) throw new Error(`${feature.name}: spacing cannot be zero.`);
        const sourceState = feature.source === "feature" && feature.sourceFeatureId ? operationStates.get(feature.sourceFeatureId) : undefined;
        current = applyLinearPatternFeature(brep, current, feature, sourceState);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "polarPattern") {
        if (feature.count < 2 || feature.count > 50) throw new Error(`${feature.name}: count must be between 2 and 50.`);
        if (Math.abs(feature.angle) < 0.1 || Math.abs(feature.angle) > 360) throw new Error(`${feature.name}: angle must be between -360 and 360 degrees and cannot be zero.`);
        const sourceState = feature.source === "feature" && feature.sourceFeatureId ? operationStates.get(feature.sourceFeatureId) : undefined;
        current = applyPolarPatternFeature(brep, current, feature, sourceState);
        solids.set(objectId, current);
        markFeatureCompleted(feature.id);
      } else if (feature.kind === "objectBoolean") {
        const sourceSolid = solids.get(feature.sourceObjectId);
        const sourceObject = objects.get(feature.sourceObjectId);
        const targetObject = objects.get(objectId);
        if (!sourceSolid || !sourceObject || !targetObject) throw new Error(`${feature.name}: reference object is no longer available.`);
        if (feature.sourceObjectId === objectId) throw new Error(`${feature.name}: an object cannot be combined with itself.`);
        const tool = solidInTargetObjectSpace(brep, sourceSolid, sourceObject, targetObject);
        current = applyObjectBooleanFeature(brep, current, tool, feature);
        solids.set(objectId, current);
        operationStates.set(feature.id, {
          before: previousSolid,
          after: current,
          ...(feature.operation === "add" ? { added: tool, removed: null } : feature.operation === "cut" ? { added: null, removed: tool } : {}),
        });
        markFeatureCompleted(feature.id);
      }
      if (!operationStates.has(feature.id)) operationStates.set(feature.id, { before: previousSolid, after: current });
      recordFeatureSolid(feature.id, objectId, current);
      if (feature.id === contextFeatureId) {
        const selectedResult = solids.get(objectId);
        const removedMaterial = feature.kind === "fillet" || feature.kind === "shell" || (feature.kind === "faceExtrude" && feature.operation === "cut") || (feature.kind === "revolve" && feature.operation !== "add") || (feature.kind === "objectBoolean" && feature.operation !== "add");
        let detail: RenderableShape | null = null;
        if (selectedResult && feature.kind === "fillet") {
          const changedRegions = [
            resultValue<AnySolid>(brep, brep.cut(previousSolid, selectedResult)),
            resultValue<AnySolid>(brep, brep.cut(selectedResult, previousSolid)),
          ].filter((shape) => !brep.isEmpty(shape));
          detail = changedRegions.length === 1 ? changedRegions[0] : changedRegions.length > 1 ? brep.compound(changedRegions) : null;
        } else if (selectedResult) {
          detail = resultValue<AnySolid>(brep, removedMaterial ? brep.cut(previousSolid, selectedResult) : brep.cut(selectedResult, previousSolid));
        }
        operationContext = selectedResult ? {
          featureId: feature.id,
          objectId,
          color: objects.get(objectId)?.color ?? "#d41721",
          mesh: meshShape(brep, applyObjectTransform(brep, selectedResult, objects.get(objectId))),
          selectionMesh,
          extrusionBounds,
          detailMesh: detail ? meshShape(brep, applyObjectTransform(brep, detail, objects.get(objectId))) : undefined,
          detailColor: feature.kind === "shell" || (feature.kind === "faceExtrude" && feature.operation === "cut") ? "red" : "green",
        } : null;
        if (stopAtContext) return { mesh: null, objectRecords: [], operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
      }
    }
  } catch (error) {
    return { ...buildRenderOutput(brep, document, solids, objects, reusableObjectIds, incrementalRender, meshOptions, includeCombinedMesh, renderMeshes, outputObjectIds), operationContext, completedFeatureIds, failedFeatureId: activeFeatureId, warning: errorMessage(error) };
  }

  if (reuseObjectCache) {
    const activeObjectIds = new Set(document.objects.map((object) => object.id));
    const activeFeatureIds = new Set(document.features.map((feature) => feature.id));
    // A suppressed last solid removes its mesh from the renderer. Do not keep
    // an older object cache entry that could later mark its mesh as unchanged
    // when the feature is reactivated and the renderer no longer has it.
    for (const objectId of cachedObjectSolids.keys()) if (!activeObjectIds.has(objectId) || !solids.has(objectId)) cachedObjectSolids.delete(objectId);
    for (const featureId of cachedFeatureSolids.keys()) if (!activeFeatureIds.has(featureId)) cachedFeatureSolids.delete(featureId);
    for (const [featureId, snapshot] of featureSolidSnapshots) {
      cachedFeatureSolids.set(featureId, {
        fingerprint: prefixFingerprint(snapshot.objectId, featureId),
        objectId: snapshot.objectId,
        solid: snapshot.solid,
        state: operationStates.get(featureId),
      });
    }
    for (const [objectId, solid] of solids) {
      if (!activeObjectIds.has(objectId)) continue;
      cachedObjectSolids.set(objectId, {
        fingerprint: parametricObjectGeometryFingerprint(document, objectId),
        solid,
      });
    }
  }

  reportProgress(total - 1, "meshing");
  const result = { ...buildRenderOutput(brep, document, solids, objects, reusableObjectIds, incrementalRender, meshOptions, includeCombinedMesh, renderMeshes, outputObjectIds), operationContext, completedFeatureIds, failedFeatureId: null, warning: null };
  reportProgress(total, "ready");
  return result;
}

export function buildParametricModel(document: ParametricDocument, incrementalRender = false, onProgress?: (progress: ParametricBuildProgress) => void): Promise<BuildResult> {
  return buildParametricModelInternal(document, null, false, incrementalRender, undefined, true, true, undefined, onProgress);
}

export async function buildParametricStlMeshes(document: ParametricDocument, quality: StlTessellationQuality, objectIds?: readonly string[]): Promise<RenderMesh[]> {
  const selected = objectIds === undefined ? undefined : new Set(objectIds);
  const result = await buildParametricModelInternal(document, null, false, false, STL_TESSELLATION[quality], false, true, selected);
  if (result.failedFeatureId || result.warning) throw new Error(result.warning ?? "The model could not be tessellated for STL export.");
  return result.objectRecords.map((record) => record.mesh);
}

export async function buildParametricOperationContext(document: ParametricDocument, featureId: string): Promise<BuildResult["operationContext"]> {
  return (await buildParametricModelInternal(document, featureId, true)).operationContext;
}

export function omitParallelRenderEdges(
  lines: Float32Array,
  groups: Array<{ start: number; count: number; edgeId: number }>,
  directions: Direction3[],
) {
  if (!directions.length || !groups.length) return { edges: lines, edgeGroups: groups.map((group) => ({ ...group })) };
  const retained: number[] = [];
  const edgeGroups: Array<{ start: number; count: number; edgeId: number }> = [];
  for (const group of groups) {
    const start = group.start * 3;
    const end = (group.start + group.count) * 3;
    const parallel = directions.some((direction) => {
      let hasLength = false;
      for (let offset = start; offset + 5 < end; offset += 6) {
        const x = lines[offset + 3] - lines[offset];
        const y = lines[offset + 4] - lines[offset + 1];
        const z = lines[offset + 5] - lines[offset + 2];
        const length = Math.hypot(x, y, z);
        if (length <= 1e-7) continue;
        hasLength = true;
        const cosine = Math.abs((x * direction[0] + y * direction[1] + z * direction[2]) / length);
        if (cosine < 0.9999) return false;
      }
      return hasLength;
    });
    if (parallel) continue;
    edgeGroups.push({ start: retained.length / 3, count: group.count, edgeId: group.edgeId });
    for (let offset = start; offset < end; offset += 1) retained.push(lines[offset]);
  }
  return { edges: new Float32Array(retained), edgeGroups };
}

function meshShape(brep: Brep, shape: RenderableShape, omittedEdgeDirections: Direction3[] = [], options: MeshShapeOptions = { tolerance: 0.15, angularTolerance: 0.25 }): RenderMesh {
  const triangles = brep.mesh(shape, options);
  const edgeMesh = brep.meshEdges(shape, { tolerance: Math.min(0.12, options.tolerance), angularTolerance: Math.min(0.2, options.angularTolerance) });
  const displayEdges = omitParallelRenderEdges(edgeMesh.lines, edgeMesh.edgeGroups, omittedEdgeDirections);
  const bounds = brep.getBounds(shape);
  const volumeResult = brep.measureVolume(shape);
  return {
    // The kernel may expose views backed by reusable WASM memory. Build results
    // are transferred out of the CAD worker, which detaches their ArrayBuffers;
    // keeping those views here would therefore poison a later incremental mesh
    // of the same solid (a sketch-only history change is a common trigger).
    positions: new Float32Array(triangles.vertices),
    normals: orientedMeshNormals(triangles.vertices, triangles.normals, triangles.triangles),
    indices: new Uint32Array(triangles.triangles),
    edges: new Float32Array(displayEdges.edges),
    faceGroups: triangles.faceGroups.map((group) => ({ ...group })),
    edgeGroups: displayEdges.edgeGroups,
    metrics: {
      width: bounds.xMax - bounds.xMin,
      depth: bounds.yMax - bounds.yMin,
      height: bounds.zMax - bounds.zMin,
      volume: brep.unwrapOr(volumeResult, 0),
    },
  };
}

async function buildExportSolids(document: ParametricDocument) {
  const brep = await loadBrepWithOcct();
  const sketches = new Map<string, SketchFeature>();
  const objects = new Map(document.objects.map((object) => [object.id, object]));
  const solids = new Map<string, AnySolid>();
  const operationStates = new Map<string, OperationSolidState>();
  let lastObjectId = "legacy";
  for (const feature of topologicallySortedParametricFeatures(document)) {
    if (feature.suppressed || isEmptyTorus(feature) || feature.kind === "extrude" && feature.pathSketchId && normalizeSweepProgress(feature.pathProgress) === 0) continue;
    if (feature.kind === "sketch") {
      sketches.set(feature.id, feature);
      continue;
    }
    if (feature.kind === "importedStep") {
      const objectId = feature.objectId ?? "legacy";
      if (solids.has(objectId)) throw new Error(`${feature.name}: imported STEP must be the first operation in the object.`);
      lastObjectId = objectId;
      const result = await solidFromImportedStep(brep, feature);
      solids.set(objectId, result);
      operationStates.set(feature.id, { before: null, after: result });
      continue;
    }
    if (feature.kind === "extrude" || feature.kind === "primitive") {
      const sketch = feature.kind === "extrude" ? sketches.get(feature.sketchId) : null;
      if (feature.kind === "extrude" && !sketch) throw new Error("The history contains a broken sketch reference.");
      const objectId = feature.objectId ?? "legacy";
      lastObjectId = objectId;
      const current = solids.get(objectId) ?? null;
      const tool = feature.kind === "primitive" ? solidFromPrimitive(brep, feature) : solidFromSketch(brep, sketch!, feature, document, current);
      const result = applyBooleanOperation(brep, current, tool, feature);
      solids.set(objectId, result);
      operationStates.set(feature.id, {
        before: current,
        after: result,
        ...(feature.operation === "add" ? { added: tool, removed: null } : feature.operation === "cut" ? { added: null, removed: tool } : {}),
      });
      continue;
    }
    const objectId = feature.objectId ?? lastObjectId;
    let current = solids.get(objectId) ?? null;
    if (feature.kind === "revolve" && feature.source === "sketch") {
      const result = applyRevolveFeature(brep, document, current, feature);
      lastObjectId = objectId;
      solids.set(objectId, result);
      operationStates.set(feature.id, { before: current, after: result });
      continue;
    }
    if (!current) continue;
    const previousSolid = current;
    if (feature.kind === "hole") {
      const bounds = brep.getBounds(current);
      const baseZ = feature.termination === "through-all" ? bounds.zMin - 1 : bounds.zMax - feature.depth;
      const height = feature.termination === "through-all" ? bounds.zMax - bounds.zMin + 2 : feature.depth + 1;
      const cutter = brep.cylinder(feature.diameter / 2, height, { at: [feature.x, feature.y, baseZ] });
      current = refinedBooleanSolid(brep, brep.cut(current, cutter));
      operationStates.set(feature.id, { before: previousSolid, after: current, added: null, removed: cutter });
    } else if (feature.kind === "fillet") current = applyFilletFeature(brep, document, current, feature);
    else if (feature.kind === "faceExtrude") current = applyFaceExtrudeFeature(brep, document, current, feature);
    else if (feature.kind === "shell") current = applyShellFeature(brep, document, current, feature);
    else if (feature.kind === "revolve") current = applyRevolveFeature(brep, document, current, feature);
    else if (feature.kind === "mirror") current = applyMirrorFeature(brep, current, feature);
    else if (feature.kind === "linearPattern") current = applyLinearPatternFeature(brep, current, feature, feature.source === "feature" && feature.sourceFeatureId ? operationStates.get(feature.sourceFeatureId) : undefined);
    else if (feature.kind === "polarPattern") current = applyPolarPatternFeature(brep, current, feature, feature.source === "feature" && feature.sourceFeatureId ? operationStates.get(feature.sourceFeatureId) : undefined);
    else {
      const sourceSolid = solids.get(feature.sourceObjectId);
      const sourceObject = objects.get(feature.sourceObjectId);
      const targetObject = objects.get(objectId);
      if (!sourceSolid || !sourceObject || !targetObject) throw new Error(`${feature.name}: reference object is no longer available.`);
      current = applyObjectBooleanFeature(brep, current, solidInTargetObjectSpace(brep, sourceSolid, sourceObject, targetObject), feature);
    }
    solids.set(objectId, current);
    if (!operationStates.has(feature.id)) operationStates.set(feature.id, { before: previousSolid, after: current });
  }
  return { brep, solids, objects };
}

export async function exportParametricStep(document: ParametricDocument, objectIds?: readonly string[]): Promise<Blob> {
  const { brep, solids, objects } = await buildExportSolids(document);
  // Resolve the complete history before selecting output bodies, preserving
  // cross-object boolean dependencies and each body's world transform.
  const selected = objectIds === undefined ? null : new Set(objectIds);
  const outputSolids = selected ? new Map([...solids].filter(([id]) => selected.has(id))) : solids;
  const result = combinedObjectShape(brep, worldObjectSolids(brep, outputSolids, objects));
  if (!result) throw new Error("There is no solid to export.");
  return brep.unwrap(brep.exportSTEP(result));
}

/** Support distance of the actual CAD solid, measured in the active plane frame. */
export async function parametricAlignmentTargets(document: ParametricDocument, selection: AlignmentItem[], onTarget?: (target: AlignmentTarget) => void): Promise<AlignmentTarget[]> {
  const brep = await loadBrepWithOcct();
  let modelBuilt = false;
  const ensureModel = async () => {
    if (modelBuilt) return;
    // Build the solid history only; tessellate selected operands below, once.
    const result = await buildParametricModelInternal(document, null, false, false, undefined, false, false);
    if (result.failedFeatureId || result.warning) throw new Error(result.warning ?? "The model could not be rebuilt.");
    modelBuilt = true;
  };
  const selectedObjects = new Set(selection.filter(item => item.kind === "object").map(item => item.id));
  const targets: AlignmentTarget[] = [];
  const pendingMeshes: Array<{ target: AlignmentTarget; world: RenderableShape }> = [];
  const referenceRecords = parametricReferenceRenderRecords(document);
  for (const item of selection) {
    const feature = item.kind === "feature" ? document.features.find(candidate => candidate.id === item.id) : undefined;
    if (feature && selectedObjects.has(feature.objectId ?? "")) continue;
    const object = document.objects.find(candidate => candidate.id === (item.kind === "object" ? item.id : feature?.objectId));
    if (!object || !object.visible || feature?.suppressed) continue;
    const reference = item.kind === "object" ? referenceRecords.find(record => record.objectId === item.id) : undefined;
    if (reference) {
      const min = { x: Infinity, y: Infinity, z: Infinity };
      const max = { x: -Infinity, y: -Infinity, z: -Infinity };
      const positions = reference.mesh.positions;
      for (let index = 0; index < positions.length; index += 3) {
        for (const [offset, axis] of (["x", "y", "z"] as const).entries()) {
          min[axis] = Math.min(min[axis], positions[index + offset]);
          max[axis] = Math.max(max[axis], positions[index + offset]);
        }
      }
      if (![...Object.values(min), ...Object.values(max)].every(Number.isFinite)) throw new Error("Invalid alignment bounding box.");
      targets.push({ ...item, objectId: object.id, movable: !object.locked, min, max, mesh: reference.mesh });
      onTarget?.(targets[targets.length - 1]);
      continue;
    }
    let solid: RenderableShape | undefined;
    if (item.kind === "object") { await ensureModel(); solid = cachedObjectSolids.get(object.id)?.solid; }
    else if (feature?.kind === "primitive") solid = solidFromPrimitive(brep, feature);
    else if (feature?.kind === "sketch") solid = brep.compound(feature.generatedPath ? [sweepPathWire(brep, feature)] : facesFromSketch(brep, feature));
    else if (feature?.kind === "extrude") {
      const sketch = document.features.find((candidate): candidate is SketchFeature => candidate.id === feature.sketchId && candidate.kind === "sketch");
      if (sketch) solid = solidFromSketch(brep, sketch, feature, document);
    } else if (feature) { await ensureModel(); solid = cachedFeatureSolids.get(feature.id)?.solid; }
    if (!solid) throw new Error(`${feature?.name ?? object.name}: no geometry is available for alignment.`);
    const world = applyObjectTransform(brep, solid, object);
    const bounds = brep.getBounds(world);
    const min = { x: bounds.xMin, y: bounds.yMin, z: bounds.zMin };
    const max = { x: bounds.xMax, y: bounds.yMax, z: bounds.zMax };
    if (![...Object.values(min), ...Object.values(max)].every(Number.isFinite)) throw new Error("Invalid alignment bounding box.");
    const target: AlignmentTarget = { ...item, objectId: object.id, movable: !object.locked && (item.kind === "object" || feature?.kind === "primitive" || feature?.kind === "extrude" || feature?.kind === "sketch" && feature.purpose === "user"), min, max };
    targets.push(target);
    pendingMeshes.push({ target, world });
    // Bounds are enough to draw the box and arrows. Publish all of them before
    // tessellating any of the detailed picking meshes.
    onTarget?.(target);
  }
  for (const { target, world } of pendingMeshes) {
    target.mesh = meshShape(brep, world);
    onTarget?.(target);
  }
  return targets;
}

export async function parametricDropToWorkplaneDeltas(document: ParametricDocument, selection: Array<{ id: string; kind: "object" | "feature" }>) {
  const brep = await loadBrepWithOcct();
  const selectedObjects = new Set(selection.filter(item => item.kind === "object").map(item => item.id));
  if (selectedObjects.size) {
    const result = await buildParametricModel(document);
    if (result.failedFeatureId || result.warning) throw new Error(result.warning ?? "The model could not be rebuilt.");
  }
  const { origin, xAxis, yAxis, normal } = document.workplane;
  const dot = (a: typeof normal, b: typeof normal) => a.x * b.x + a.y * b.y + a.z * b.z;
  const deltas: Array<{ id: string; kind: "object" | "feature"; delta: { x: number; y: number; z: number } }> = [];
  for (const item of selection) {
    const feature = item.kind === "feature" ? document.features.find(candidate => candidate.id === item.id) : undefined;
    if (feature && selectedObjects.has(feature.objectId ?? "")) continue;
    const object = document.objects.find(candidate => candidate.id === (item.kind === "object" ? item.id : feature?.objectId));
    if (!object || object.locked) continue;
    let solid: RenderableShape | undefined;
    if (item.kind === "object") solid = cachedObjectSolids.get(object.id)?.solid;
    else if (feature && !feature.suppressed) {
      if (feature.kind === "primitive") solid = solidFromPrimitive(brep, feature);
      else if (feature.kind === "sketch" && feature.purpose === "user") solid = brep.compound(feature.generatedPath ? [sweepPathWire(brep, feature)] : facesFromSketch(brep, feature));
      else if (feature.kind === "extrude") {
        const sketch = document.features.find((candidate): candidate is SketchFeature => candidate.id === feature.sketchId && candidate.kind === "sketch");
        if (sketch) solid = solidFromSketch(brep, sketch, feature, document);
      }
    }
    if (!solid) throw new Error(`${feature?.name ?? object.name}: no independently movable solid is available.`);
    const world = applyObjectTransform(brep, solid, object);
    const inPlane = brep.unwrap(brep.applyMatrix(world, {
      linear: [xAxis.x, xAxis.y, xAxis.z, yAxis.x, yAxis.y, yAxis.z, normal.x, normal.y, normal.z],
      translation: [-dot(xAxis, origin), -dot(yAxis, origin), -dot(normal, origin)],
    }));
    const distance = brep.getBounds(inPlane).zMin;
    if (!Number.isFinite(distance)) throw new Error("The selected geometry has no valid bounding box.");
    if (Math.abs(distance) > 1e-7) deltas.push({ ...item, delta: { x: -distance * normal.x, y: -distance * normal.y, z: -distance * normal.z } });
  }
  return deltas;
}

/** Flatten planar faces; coplanar faces retain their relative positions. */
export async function exportParametricFacesSvg(document: ParametricDocument, references: ParametricTopologyReference[]): Promise<string> {
  const { brep, solids, objects } = await buildExportSolids(document);
  const faces = references.map((reference) => {
    const solid = solids.get(reference.objectId), object = objects.get(reference.objectId);
    if (!solid || !object) throw new Error(uiText("notice.svgSelectProfile"));
    const face = resolveStoredFace(brep, document, solid, reference, reference.name);
    if (brep.faceGeomType(face) !== "PLANE") throw new Error(uiText("notice.svgSelectProfile"));
    const matrix = parametricTransformMatrix(object.transform);
    const center = new THREE.Vector3(...brep.faceCenter(face)).applyMatrix4(matrix);
    const normal = new THREE.Vector3(...brep.normalAt(face)).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)).normalize();
    return { face, matrix, center, normal, color: object.color };
  });
  if (!faces.length) throw new Error(uiText("notice.svgSelectProfile"));
  const coplanar = faces.every((face) => Math.abs(face.normal.dot(faces[0].normal)) > 1 - 1e-7 && Math.abs(face.center.clone().sub(faces[0].center).dot(faces[0].normal)) < 1e-5);
  const layers: SvgFillLayer[] = [], bounds: SvgPoint[] = [];
  let nextX = 0;
  for (const entry of faces) {
    const { face, matrix } = entry;
    const { normal, center } = coplanar ? faces[0] : entry;
    const x = new THREE.Vector3(1, 0, 0);
    if (Math.abs(normal.dot(x)) > .95) x.set(0, 1, 0);
    x.addScaledVector(normal, -x.dot(normal)).normalize();
    const y = new THREE.Vector3().crossVectors(normal, x).normalize();
    const projected = brep.getEdges(face).map((edge) => ({ edge, pointAt: (t: number) => {
      const p = new THREE.Vector3(...brep.curvePointAt(edge, t)).applyMatrix4(matrix).sub(center);
      return { x: p.dot(x), z: p.dot(y) };
    } }));
    let minX = Infinity, maxX = -Infinity;
    if (!coplanar) for (const { pointAt } of projected) for (let i = 0; i <= 64; i++) {
      const x = pointAt(i / 64).x; minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    }
    const offset = coplanar ? 0 : nextX - minX;
    if (!coplanar) nextX += maxX - minX + 5;
    const key = (p: SvgPoint) => `${Math.round(p.x * 1e5)}:${Math.round(p.z * 1e5)}`;
    const edges = projected.map(({ edge, pointAt: original }) => {
      const pointAt = (t: number) => { const p = original(t); return { x: p.x + offset, z: p.z }; };
      const a = pointAt(0), b = pointAt(1);
      return { start: key(a), end: key(b), startPoint: a, endPoint: b, command: (reversed: boolean) => {
        if (brep.getCurveType(edge) === "LINE") {
          bounds.push(a, b);
          return `L ${svgPoint(reversed ? a : b)}`;
        }
        const curve = svgCurvePath((t) => pointAt(reversed ? 1 - t : t));
        bounds.push(...curve.bounds);
        return curve.path.slice(curve.path.indexOf(" C ") + 1);
      } };
    });
    layers.push({ paths: svgContourPaths(edges), color: entry.color });
  }
  return svgFromLayers(layers, bounds, references.map((reference) => reference.name).join(" / "));
}

export async function exportParametricFaceSvg(document: ParametricDocument, reference: ParametricTopologyReference): Promise<string> {
  return exportParametricFacesSvg(document, [reference]);
}
