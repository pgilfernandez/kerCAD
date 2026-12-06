import { describe, expect, it } from "vitest";
import { createStarterDocument } from "@/lib/parametricDocument";
import { sketchFeatureSvg, sketchProfileSvg, svgCurvePath } from "@/lib/parametricSvgExport";
import type { SketchFeature } from "@/types/parametric";

describe("parametric SVG export", () => {
  it("exports a sketch in its plane at real millimeter size", () => {
    const sketch = createStarterDocument(1).features[0] as SketchFeature;
    sketch.rotation = { x: 90, y: 30, z: 45 };
    sketch.offset = 200;
    sketch.name = '<profile & "test">';
    const svg = sketchFeatureSvg(sketch, "#12ab34");
    expect(svg).toContain('width="20mm" height="20mm"');
    expect(svg).toContain('fill="#12ab34" stroke="none" fill-rule="evenodd"');
    expect(svg).toContain('viewBox="-10 -10 20 20"');
    expect(svg).toContain('&lt;profile &amp; &quot;test&quot;&gt;');
  });

  it("keeps native bezier curves, major arcs, circles, and open geometry; omits construction", () => {
    const svg = sketchProfileSvg({ points: [
      { id: "a", x: 0, z: 0, handleOut: { x: 0, z: 5 } },
      { id: "b", x: 10, z: 0, handleIn: { x: 10, z: 5 } },
      { id: "c", x: 0, z: 10 },
    ], segments: [
      { id: "bezier", kind: "bezier", startId: "a", endId: "b" },
      { id: "arc", kind: "arc", startId: "b", endId: "c", center: { x: 0, z: 0 }, clockwise: false },
      { id: "construction", startId: "a", endId: "c", construction: true },
    ], circles: [{ id: "circle", x: 3, z: 3, radius: 2 }, { id: "helper", x: 0, z: 0, radius: 100, construction: true }], constraints: [] }, "Sketch");
    expect(svg).toContain('C 0 -5 10 -5 10 0');
    expect(svg).toContain('A 10 10 0 1 1 0 -10');
    expect(svg).toContain('A 2 2');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).not.toContain('100');
  });

  it("exports single open lines and rejects empty geometry", () => {
    expect(sketchProfileSvg({ points: [{ id: "a", x: 0, z: 0 }, { id: "b", x: 10, z: 0 }], segments: [{ id: "line", startId: "a", endId: "b", kind: "line" }], constraints: [] }, "Line")).toContain('width="10mm" height="0.1mm"');
    expect(() => sketchProfileSvg({ points: [], segments: [], constraints: [] }, "Empty")).toThrow();
  });

  it("joins unordered and reversed edges into closed contours while keeping an open path open", () => {
    const svg = sketchProfileSvg({ points: [
      { id: "a", x: 0, z: 0 }, { id: "b", x: 10, z: 0 },
      { id: "c", x: 10, z: 10 }, { id: "d", x: 0, z: 10 },
      { id: "e", x: 20, z: 0 }, { id: "f", x: 30, z: 0 },
    ], segments: [
      { id: "ab", startId: "a", endId: "b", kind: "line" },
      { id: "dc", startId: "d", endId: "c", kind: "line" },
      { id: "cb", startId: "c", endId: "b", kind: "line" },
      { id: "da", startId: "d", endId: "a", kind: "line" },
      { id: "ef", startId: "e", endId: "f", kind: "line" },
    ], constraints: [] }, "Mixed");
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg.match(/ Z/g)).toHaveLength(1);
    expect(svg).toContain('M 0 0 L 10 0 L 10 -10 L 0 -10 L 0 0 Z');
    expect(svg).toContain('M 20 0 L 30 0');
  });

  it("fits smooth periodic curves without collapsing their closed endpoints", () => {
    const curve = svgCurvePath((t) => ({ x: 10 * Math.cos(t * 2 * Math.PI), z: 5 * Math.sin(t * 2 * Math.PI) }));
    expect(curve.path).toContain('M 10 0 C');
    expect(curve.path).not.toContain('NaN');
    expect(curve.bounds.some((p) => p.x <= -10)).toBe(true);
    expect(curve.bounds.some((p) => p.z >= 5)).toBe(true);
  });

  it("reverses bezier handles when closing a contour in the opposite direction", () => {
    const svg = sketchProfileSvg({ points: [
      { id: "a", x: 0, z: 0, handleOut: { x: 0, z: 5 } },
      { id: "b", x: 10, z: 0, handleIn: { x: 10, z: 5 } },
    ], segments: [{ id: "line", startId: "a", endId: "b", kind: "line" }, { id: "curve", startId: "a", endId: "b", kind: "bezier" }], constraints: [] }, "Closed curve");
    expect(svg).toContain('M 0 0 L 10 0 C 10 -5 0 -5 0 0 Z');
    expect(svg.match(/<path /g)).toHaveLength(1);
  });
});
