import { expect, test } from "@playwright/test";
import { createEmptyDocument, createParametricObject, createDrawnSketchFeature } from "../../apps/web/src/lib/parametricDocument";
import { openProjectDashboard } from "../fixtures/editorBrowserSession";

test("keeps linear dimension text upright while editing and accepts calculations", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const document = createEmptyDocument();
  document.workplane.snapSpacing = 2;
  document.name = "Dimension orientation";
  const object = createParametricObject(1);
  const sketch = createDrawnSketchFeature(1, {
    points: [{ id: "a", x: -20, z: 0 }, { id: "b", x: 20, z: 0 }],
    segments: [{ id: "line", startId: "a", endId: "b", kind: "line" }],
    constraints: [{ id: "length", kind: "distance", segmentId: "line", axis: "aligned", value: 40 }],
  });
  sketch.objectId = object.id;
  document.objects.push(object); document.features.push(sketch);
  await openProjectDashboard(page, document);
  await page.evaluate(() => localStorage.setItem("kercad.sketch-getting-started.v1.dismissed", "true"));
  await page.locator(".card-open").filter({ hasText: document.name }).click();
  await expect(page.locator("main.kercad-reference-shell")).not.toHaveAttribute("inert", "", { timeout: 60_000 });
  await page.locator(".kercad-operation-select").filter({ hasText: sketch.name }).click();
  await page.locator(".kercad-edit-sketch-button").click();
  const dimension = page.locator(".sketch-dimension-editor-group");
  await dimension.click();
  const input = dimension.getByRole("textbox", { name: "Length", exact: true });
  await expect(input).toBeFocused();
  await expect(dimension.locator("foreignObject button:visible")).toHaveCount(0);
  const fieldStyle = await dimension.locator(".kercad-advanced-number-group").evaluate((element) => {
    const style = getComputedStyle(element);
    return { border: style.borderTopWidth, background: style.backgroundColor, shadow: style.boxShadow };
  });
  expect(fieldStyle).toEqual({ border: "0px", background: "rgba(0, 0, 0, 0)", shadow: "none" });
  const orientation = await input.evaluate((element) => {
    const foreignObject = element.closest("foreignObject") as SVGGraphicsElement;
    const svg = foreignObject.getScreenCTM()!;
    let matrix = new DOMMatrix([svg.a, svg.b, svg.c, svg.d, svg.e, svg.f]);
    const ancestors: Element[] = [];
    for (let node: Element | null = element; node && node !== foreignObject; node = node.parentElement) ancestors.unshift(node);
    for (const node of ancestors) {
      const transform = getComputedStyle(node).transform;
      if (transform !== "none") matrix = matrix.multiply(new DOMMatrix(transform));
    }
    return { x: matrix.a, y: matrix.d, determinant: matrix.a * matrix.d - matrix.b * matrix.c };
  });
  expect(orientation.x).toBeGreaterThan(0);
  expect(orientation.y).toBeGreaterThan(0);
  expect(orientation.determinant).toBeGreaterThan(0);
  await page.screenshot({ path: test.info().outputPath("linear-dimension-edit.png") });
  await input.fill("20+25");
  await input.press("Enter");
  await expect(dimension.locator(".sketch-dimension-editor-value")).toHaveText(/45/);
  await dimension.click();
  await input.fill("2cm + 1in");
  await input.press("Enter");
  await expect(dimension.locator(".sketch-dimension-editor-value")).toHaveText(/45\.4/);
  await dimension.click();
  await input.hover();
  await page.mouse.wheel(0, -100);
  await expect(input).toHaveValue(/46\.4/);
  await page.mouse.wheel(0, 100);
  await expect(input).toHaveValue(/45\.4/);
  await page.getByRole("button", { name: "Snap spacing", exact: true }).click();
  await page.locator("#kercad-snap-spacing-options").getByRole("button", { name: "5 mm", exact: true }).click();
  await dimension.click();
  await input.hover();
  await page.mouse.wheel(0, -100);
  await expect(input).toHaveValue(/47\.9/);
});
