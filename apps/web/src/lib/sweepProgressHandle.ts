import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { pointAtPathProgress, snapSweepProgress, type SweepPathPoint } from "@/lib/sweepProgress";
import { PARAMETER_HANDLE_RENDER_ORDER } from "@/lib/viewportRenderOrder";

export function attachSweepProgressHandle(model: THREE.Group, camera: THREE.Camera, canvas: HTMLCanvasElement, controls: OrbitControls,
  points: SweepPathPoint[], value: number, snapping: boolean, invalidate: () => void, preview: (value: number | null) => void, commit: (value: number) => void) {
  const layer = new THREE.Group();
  layer.userData.viewportOverlay = true;
  const icon = document.createElement("canvas"); icon.width = icon.height = 64;
  const context = icon.getContext("2d")!;
  context.beginPath(); context.arc(32, 32, 26, 0, Math.PI * 2);
  context.fillStyle = "#f0b83f"; context.fill(); context.lineWidth = 4; context.strokeStyle = "#b67c00"; context.stroke();
  const texture = new THREE.CanvasTexture(icon); texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false });
  const handle = new THREE.Sprite(material); handle.renderOrder = PARAMETER_HANDLE_RENDER_ORDER;
  const diameterPixels = 36;
  handle.userData.yellowManipulatorDiameterPixels = diameterPixels * 56 / 64;
  layer.add(handle);
  const geometry = new THREE.BufferGeometry().setFromPoints(points.map((point) => new THREE.Vector3(point.x, point.y, point.z)));
  const guideMaterial = new THREE.LineBasicMaterial({ color: "#d6a600", transparent: true, opacity: .6, depthTest: false, depthWrite: false });
  const guide = new THREE.Line(geometry, guideMaterial); guide.renderOrder = PARAMETER_HANDLE_RENDER_ORDER - 1;
  layer.add(guide); model.add(layer);
  const lengths = points.slice(1).map((point, index) => point.pathDistance !== undefined && points[index].pathDistance !== undefined
    ? point.pathDistance - points[index].pathDistance! : new THREE.Vector3(point.x, point.y, point.z).distanceTo(new THREE.Vector3(points[index].x, points[index].y, points[index].z)));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let progress = value;
  let drag: { id: number; damping: boolean; enabled: boolean } | null = null;
  const raycaster = new THREE.Raycaster();
  const update = () => {
    handle.position.copy(pointAtPathProgress(points, progress));
    handle.updateWorldMatrix(true, false);
    const world = handle.getWorldPosition(new THREE.Vector3());
    const height = Math.max(1, canvas.clientHeight);
    // The disc occupies 56/64 of its sprite. At 36 px its visible outline
    // matches the other 28 px yellow handles and their 1.12x outline.
    const diameter = camera instanceof THREE.OrthographicCamera ? (camera.top - camera.bottom) / camera.zoom * diameterPixels / height
      : camera instanceof THREE.PerspectiveCamera ? 2 * camera.position.distanceTo(world) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * diameterPixels / height : 1;
    handle.scale.setScalar(diameter);
    handle.updateWorldMatrix(true, false);
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || drag) return;
    const bounds = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX - bounds.left) / bounds.width * 2 - 1, -(event.clientY - bounds.top) / bounds.height * 2 + 1), camera);
    if (!raycaster.intersectObject(handle).length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    drag = { id: event.pointerId, damping: controls.enableDamping, enabled: controls.enabled };
    controls.enabled = false; controls.enableDamping = false;
    canvas.setPointerCapture(event.pointerId);
    preview(progress);
  };
  const move = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const bounds = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(event.clientX - bounds.left, event.clientY - bounds.top);
    const projected = points.map((point) => {
      const local = new THREE.Vector3(point.x, point.y, point.z), world = model.localToWorld(local).project(camera);
      return new THREE.Vector2((world.x + 1) * bounds.width / 2, (1 - world.y) * bounds.height / 2);
    });
    let bestDistance = Infinity, bestProgress = progress, walked = 0;
    for (let index = 0; index < lengths.length; index++) {
      const direction = projected[index + 1].clone().sub(projected[index]);
      const t = THREE.MathUtils.clamp(pointer.clone().sub(projected[index]).dot(direction) / Math.max(direction.lengthSq(), 1e-12), 0, 1);
      const distance = projected[index].clone().addScaledVector(direction, t).distanceToSquared(pointer);
      const candidate = total ? (walked + lengths[index] * t) / total * 100 : 0;
      if (distance < bestDistance - .01 || Math.abs(distance - bestDistance) <= .01 && Math.abs(candidate - progress) < Math.abs(bestProgress - progress)) {
        bestDistance = distance; bestProgress = candidate;
      }
      walked += lengths[index];
    }
    progress = snapSweepProgress(bestProgress, snapping);
    update(); preview(progress); invalidate();
  };
  const finish = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const previous = drag; drag = null;
    controls.enabled = previous.enabled; controls.enableDamping = previous.damping;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    preview(null);
    if (event.type === "pointerup") commit(progress);
    else { progress = value; update(); invalidate(); }
  };
  canvas.addEventListener("pointerdown", down, true); canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerup", finish, true); canvas.addEventListener("pointercancel", finish, true); canvas.addEventListener("lostpointercapture", finish, true);
  update(); invalidate();
  return { group: layer, update, handle, progress: () => progress, dispose: () => {
    if (drag) { controls.enabled = drag.enabled; controls.enableDamping = drag.damping; drag = null; preview(null); }
    canvas.removeEventListener("pointerdown", down, true); canvas.removeEventListener("pointermove", move, true);
    canvas.removeEventListener("pointerup", finish, true); canvas.removeEventListener("pointercancel", finish, true); canvas.removeEventListener("lostpointercapture", finish, true);
    layer.removeFromParent(); texture.dispose(); material.dispose(); geometry.dispose(); guideMaterial.dispose(); invalidate();
  } };
}
