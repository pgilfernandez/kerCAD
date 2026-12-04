import { describe, expect, it } from "vitest";
import { DoubleSide, Texture } from "three";
import { referenceImageMaterial } from "@/lib/referenceImageMaterial";

describe("reference image depth", () => {
  it("occludes lower images regardless of transparent-object sorting", () => {
    const texture = new Texture();
    const material = referenceImageMaterial(texture, 1);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(true);
    expect(material.map).toBe(texture);
    expect(material.side).toBe(DoubleSide);
    material.dispose();
    texture.dispose();
  });

  it("discards transparent pixels before they can occlude an image below", () => {
    const material = referenceImageMaterial(new Texture(), 1);
    expect(material.transparent).toBe(true);
    expect(material.alphaTest).toBeGreaterThan(0);
    expect(material.alphaTest).toBeLessThan(0.01);
    material.map?.dispose();
    material.dispose();
  });

  it("preserves blending with the geometry behind translucent references", () => {
    const material = referenceImageMaterial(new Texture(), 0.4);
    expect(material.opacity).toBe(0.4);
    expect(material.depthWrite).toBe(false);
    expect(material.transparent).toBe(true);
    material.map?.dispose();
    material.dispose();
  });
});
