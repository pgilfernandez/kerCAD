import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { APP_ACCENT_CHANGE_EVENT } from "@/lib/appAccent";
import { PARAMETER_HANDLE_RENDER_ORDER } from "@/lib/viewportRenderOrder";
import type { ParametricScaleTarget, ScaleAxis } from "@/lib/parametricScaleManipulator";

const axes = ["x", "y", "z"] as const;
const planes = {
  x: { axes: ["y", "z"], rotation: new THREE.Euler(Math.PI / 2, 0, Math.PI / 2, "ZYX") },
  y: { axes: ["x", "z"], rotation: new THREE.Euler(Math.PI / 2, 0, 0) },
  z: { axes: ["x", "y"], rotation: new THREE.Euler() },
} as const;
const normal = (axis: ScaleAxis) => new THREE.Vector3().setComponent(axes.indexOf(axis), 1);
const corners = Array.from({ length: 8 }, (_, index) => new THREE.Vector3(index & 1 ? 1 : -1, index & 2 ? 1 : -1, index & 4 ? 1 : -1));
const showPlanarHandles = false;
const handleAxes: readonly (ScaleAxis | null)[] = showPlanarHandles ? [...axes, null] : [null];
const handles = corners.flatMap((corner, vertexIndex) => handleAxes.map((axis) => ({ corner, vertexIndex, axis })));
const handleSizePx = 34;
const cornerHandleSizePx = 33.15;

export type ScaleDimension = { axis: ScaleAxis; start: THREE.Vector3; end: THREE.Vector3; outward: THREE.Vector3[]; size: number };

export function attachScaleManipulator(model: THREE.Group, camera: THREE.Camera, canvas: HTMLCanvasElement, controls: OrbitControls, target: ParametricScaleTarget, snap: number, dark: boolean, invalidate: () => void, onCommit: (factors: THREE.Vector3, pivot: THREE.Vector3) => void, onDimensions: (dimensions: ScaleDimension[]) => void) {
  const group = new THREE.Group();
  group.renderOrder = PARAMETER_HANDLE_RENDER_ORDER;
  group.matrixAutoUpdate = false;
  group.matrix.copy(target.matrix);
  const outline = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color: dark ? 0xffffff : 0x000000, linewidth: 2, opacity: .15, transparent: true, depthTest: false, depthWrite: false }));
  outline.renderOrder = 40;
  // Use the overlay pass so the translucent grid cannot tint the handles.
  // NoBlending keeps their fill fully opaque in that pass.
  const handleMaterial = () => new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 1, blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false, forceSinglePass: true });
  // Both layers follow the same transforms; the inset fill leaves a coplanar border.
  const squares = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), handleMaterial(), handles.length);
  const fills = new THREE.InstancedMesh(new THREE.PlaneGeometry(.87, .87), handleMaterial(), handles.length);
  squares.renderOrder = 41;
  fills.renderOrder = 42;
  squares.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  fills.instanceMatrix = squares.instanceMatrix;
  fills.frustumCulled = false;
  group.add(outline, squares, fills);
  model.add(group);
  const tint = new THREE.Color(), highlight = new THREE.Color(), white = new THREE.Color(0xffffff);
  const axisLength = new THREE.Vector3(...axes.map((axis) => normal(axis).applyMatrix3(new THREE.Matrix3().setFromMatrix4(target.matrix)).length()) as [number, number, number]);
  let hover = -1;
  const refreshAccent = () => {
    highlight.set(getComputedStyle(canvas).getPropertyValue("--accent-solid").trim() || "#1269eb");
    squares.material.color.copy(highlight).multiplyScalar(.68);
    tint.copy(highlight).lerp(white, .1);
    handles.forEach((_, index) => fills.setColorAt(index, index === hover ? highlight : tint));
    if (fills.instanceColor) fills.instanceColor.needsUpdate = true;
    invalidate();
  };
  const colorHandle = (index: number) => {
    if (hover === index) return;
    if (hover >= 0) fills.setColorAt(hover, tint);
    if (index >= 0) fills.setColorAt(index, highlight);
    hover = index;
    if (fills.instanceColor) fills.instanceColor.needsUpdate = true;
    invalidate();
  };
  const vertices = corners.map(() => new THREE.Vector3());
  const dimensions = new THREE.Vector3();
  const instance = new THREE.Object3D(), cameraPoint = new THREE.Vector3();
  const viewRotation = new THREE.Quaternion();
  const diamondRotation = new THREE.Quaternion().setFromAxisAngle(normal("z"), Math.PI / 4);
  const worldCorner = new THREE.Vector3(), inverseGroup = new THREE.Matrix4(), cornerMatrix = new THREE.Matrix4();
  const positionSquares = () => {
    group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const unitsPerPixel = 2 / (Math.max(1, canvas.clientHeight) * Math.abs(camera.projectionMatrix.elements[5]));
    const sizes = vertices.map((vertex) => {
      const depth = camera instanceof THREE.PerspectiveCamera ? -cameraPoint.copy(vertex).applyMatrix4(group.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z : 1;
      return handleSizePx * unitsPerPixel * Math.max(.001, depth);
    });
    inverseGroup.copy(group.matrixWorld).invert();
    camera.getWorldQuaternion(viewRotation).multiply(diamondRotation);
    handles.forEach(({ corner, axis, vertexIndex }, index) => {
      const size = sizes[vertexIndex];
      if (axis === null) {
        const side = size * cornerHandleSizePx / (handleSizePx * Math.SQRT2);
        worldCorner.copy(vertices[vertexIndex]).applyMatrix4(group.matrixWorld);
        cornerMatrix.compose(worldCorner, viewRotation, instance.scale.setScalar(side)).premultiply(inverseGroup);
        squares.setMatrixAt(index, cornerMatrix);
        return;
      }
      const [u, v] = planes[axis].axes;
      instance.position.copy(vertices[vertexIndex]);
      instance.position[u] -= corner[u] * Math.min(size / axisLength[u] * .62, dimensions[u] / 4);
      instance.position[v] -= corner[v] * Math.min(size / axisLength[v] * .62, dimensions[v] / 4);
      instance.rotation.copy(planes[axis].rotation);
      instance.scale.set(size / axisLength[u], size / axisLength[v], 1);
      instance.updateMatrix();
      squares.setMatrixAt(index, instance.matrix);
    });
    squares.instanceMatrix.needsUpdate = true;
    squares.computeBoundingSphere();
    group.updateWorldMatrix(true, true);
    invalidate();
  };
  const draw = (bounds: THREE.Box3) => {
    corners.forEach((sign, i) => {
      for (const axis of axes) vertices[i][axis] = sign[axis] > 0 ? bounds.max[axis] : bounds.min[axis];
    });
    const edges: number[] = [];
    for (let i = 0; i < 8; i++) for (const mask of [1, 2, 4]) {
      if (!(i & mask)) edges.push(...vertices[i].toArray(), ...vertices[i | mask].toArray());
    }
    outline.geometry.setPositions(edges);
    bounds.getSize(dimensions);
    positionSquares();
  };
  const raycaster = new THREE.Raycaster(), initialDimensions = target.bounds.getSize(new THREE.Vector3());
  type DragProjection = { plane: THREE.Plane; inverse: THREE.Matrix4; start: THREE.Vector3; proportional?: { startScreen: THREE.Vector2; diagonal: THREE.Vector2 } };
  let drag: { id: number; index: number; projection: DragProjection; pivot: THREE.Vector3; factors: THREE.Vector3; controlsEnabled: boolean; damping: boolean } | null = null;
  const updateDimensions = () => {
    if (!drag) return;
    const { axis, vertexIndex } = handles[drag.index];
    if (axis !== null) return;
    const { factors } = drag;
    const toWorld = (index: number) => vertices[index].clone().applyMatrix4(group.matrixWorld);
    const start = toWorld(vertexIndex);
    const adjacent = axes.map((_, index) => toWorld(vertexIndex ^ (1 << index)));
    const outward = adjacent.map((end) => start.clone().sub(end).normalize());
    const viewDirection = camera.getWorldDirection(new THREE.Vector3());
    onDimensions(axes.flatMap((axis, index) => {
      const alignedWithView = Math.abs(outward[index].dot(viewDirection)) > 1 - 1e-8;
      if (alignedWithView && Math.abs(factors[axis] - 1) < 1e-7) return [];
      return [{
        axis,
        start,
        end: adjacent[index],
        outward: outward.filter((_, otherIndex) => otherIndex !== index),
        size: start.distanceTo(adjacent[index]),
      }];
    }));
  };
  const refreshProjection = () => {
    positionSquares();
    updateDimensions();
  };
  const setRay = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2), camera);
  };
  const pick = () => raycaster.intersectObject(squares, false).find(({ instanceId }) => {
    if (instanceId === undefined) return false;
    const axis = handles[instanceId].axis;
    if (axis === null) return true;
    const n = normal(axis).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(group.matrixWorld));
    return Math.abs(n.dot(raycaster.ray.direction)) > .05;
  });
  const down = (event: PointerEvent) => {
    if (drag || event.button !== 0) return;
    setRay(event);
    const hit = pick();
    if (hit?.instanceId === undefined) return;
    const index = hit.instanceId;
    const { corner, axis, vertexIndex } = handles[index];
    const pivot = new THREE.Vector3(...axes.map((key) => corner[key] > 0 ? target.bounds.min[key] : target.bounds.max[key]) as [number, number, number]);
    const inverse = group.matrixWorld.clone().invert();
    const direction = axis === null ? camera.getWorldDirection(new THREE.Vector3()) : normal(axis).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(group.matrixWorld));
    const projection: DragProjection = { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(direction, hit.point), inverse, start: hit.point.clone().applyMatrix4(inverse) };
    if (axis === null) {
      const rect = canvas.getBoundingClientRect();
      const project = (point: THREE.Vector3) => point.clone().applyMatrix4(group.matrixWorld).project(camera);
      const screenDelta = project(vertices[vertexIndex]).sub(project(pivot));
      const diagonal = new THREE.Vector2(screenDelta.x * rect.width / 2, -screenDelta.y * rect.height / 2);
      // The projected corners can nearly overlap when viewed down the body diagonal.
      if (diagonal.lengthSq() < 32 ** 2) diagonal.set(0, -Math.max(48, rect.height / 5));
      projection.proportional = { startScreen: new THREE.Vector2(event.clientX, event.clientY), diagonal };
    }
    drag = { id: event.pointerId, index, projection, pivot, factors: new THREE.Vector3(1, 1, 1), controlsEnabled: controls.enabled, damping: controls.enableDamping };
    event.preventDefault();
    event.stopImmediatePropagation();
    controls.enabled = false;
    controls.enableDamping = false;
    canvas.setPointerCapture(event.pointerId);
    colorHandle(index);
    updateDimensions();
  };
  const move = (event: PointerEvent) => {
    setRay(event);
    if (!drag) { colorHandle(pick()?.instanceId ?? -1); return; }
    if (event.pointerId !== drag.id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const { corner, axis } = handles[drag.index];
    const projection = drag.projection;
    const factors = new THREE.Vector3(1, 1, 1);
    if (event.shiftKey && projection.proportional) {
      const { startScreen, diagonal } = projection.proportional;
      const delta = new THREE.Vector2(event.clientX, event.clientY).sub(startScreen);
      let factor = 1 + delta.dot(diagonal) / diagonal.lengthSq();
      const size = Math.max(...axes.map((key) => initialDimensions[key] * axisLength[key]));
      if (snap > 0 && Math.abs(factor - 1) > 1e-8) factor = Math.round(size * factor / snap) * snap / size;
      factors.setScalar(Math.max(target.minimum.x, target.minimum.y, target.minimum.z, factor));
    } else {
      const point = raycaster.ray.intersectPlane(projection.plane, new THREE.Vector3());
      if (!point) return;
      const delta = point.applyMatrix4(projection.inverse).sub(projection.start);
      for (const key of axis === null ? axes : planes[axis].axes) {
        if (target.linkedXY && axis !== null && axis !== "z" && key !== "z") continue;
        const size = initialDimensions[key] + delta[key] * corner[key];
        if (Math.abs(size - initialDimensions[key]) < 1e-8) continue;
        const step = snap / axisLength[key];
        factors[key] = Math.max(target.minimum[key], (step > 0 ? Math.round(size / step) * step : size) / initialDimensions[key]);
      }
      if (target.linkedXY && (axis === null || axis === "z")) {
        const factor = Math.abs(factors.x - 1) >= Math.abs(factors.y - 1) ? factors.x : factors.y;
        factors.x = factors.y = Math.max(target.minimum.x, target.minimum.y, factor);
      }
    }
    drag.factors = factors;
    const scaled = (corner: THREE.Vector3) => corner.clone().sub(drag!.pivot).multiply(factors).add(drag!.pivot);
    draw(new THREE.Box3(scaled(target.bounds.min), scaled(target.bounds.max)));
    updateDimensions();
  };
  const settle = (commit: boolean) => {
    if (!drag) return;
    const completed = drag;
    drag = null;
    onDimensions([]);
    controls.enabled = completed.controlsEnabled;
    controls.enableDamping = completed.damping;
    if (canvas.hasPointerCapture(completed.id)) canvas.releasePointerCapture(completed.id);
    draw(target.bounds);
    colorHandle(-1);
    if (commit && axes.some((axis) => Math.abs(completed.factors[axis] - 1) > 1e-7)) onCommit(completed.factors, completed.pivot);
  };
  const finish = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    settle(event.type === "pointerup");
  };
  const escape = (event: KeyboardEvent) => {
    if (!drag || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    settle(false);
  };
  const leave = () => { if (!drag) colorHandle(-1); };
  canvas.addEventListener("pointerdown", down, true);
  canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerup", finish, true);
  canvas.addEventListener("pointercancel", finish, true);
  canvas.addEventListener("lostpointercapture", finish, true);
  canvas.addEventListener("pointerleave", leave);
  window.addEventListener("keydown", escape, true);
  window.addEventListener(APP_ACCENT_CHANGE_EVENT, refreshAccent);
  controls.addEventListener("change", refreshProjection);
  const resize = new ResizeObserver(refreshProjection);
  resize.observe(canvas);
  refreshAccent();
  draw(target.bounds);
  return { group, dispose: () => {
    settle(false);
    resize.disconnect();
    controls.removeEventListener("change", refreshProjection);
    window.removeEventListener("keydown", escape, true);
    window.removeEventListener(APP_ACCENT_CHANGE_EVENT, refreshAccent);
    canvas.removeEventListener("pointerdown", down, true);
    canvas.removeEventListener("pointermove", move, true);
    canvas.removeEventListener("pointerup", finish, true);
    canvas.removeEventListener("pointercancel", finish, true);
    canvas.removeEventListener("lostpointercapture", finish, true);
    canvas.removeEventListener("pointerleave", leave);
    group.removeFromParent();
    outline.geometry.dispose();
    outline.material.dispose();
    squares.geometry.dispose();
    squares.material.dispose();
    squares.dispose();
    fills.geometry.dispose();
    fills.material.dispose();
    fills.dispose();
    invalidate();
  } };
}
