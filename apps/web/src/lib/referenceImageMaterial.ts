import { DoubleSide, MeshBasicMaterial, type Texture } from "three";

export function referenceImageMaterial(texture: Texture, opacity: number) {
  return new MeshBasicMaterial({
    map: texture,
    side: DoubleSide,
    transparent: true,
    opacity,
    // Opaque image planes must occlude each other by their actual depth,
    // even when Three.js sorts their centers in the opposite order.
    depthWrite: opacity >= 1,
    // Fully transparent PNG pixels must leave the depth buffer untouched.
    alphaTest: 1 / 255,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}
