import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { createEmptyDocument, createParametricObject, createPrimitiveFeature } from "../../apps/web/src/lib/parametricDocument";
import { kercadTranslate } from "../../apps/web/src/lib/kercadI18n";
import { openProjectDashboard } from "../fixtures/editorBrowserSession";

test("opens and reopens edited projects deselected and fitted to all geometry", async ({ page }) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const document = createEmptyDocument();
  document.name = "Open view framing";
  for (let index = 0; index < 2; index++) {
    const object = createParametricObject(index + 1, { x: 500 + index * 200, y: 300, z: 0 });
    object.color = index === 0 ? "#dd11dd" : "#11dd22";
    const feature = createPrimitiveFeature("roundedBox", index + 1);
    feature.objectId = object.id;
    feature.width = 40; feature.depth = 40; feature.height = 40;
    document.objects.push(object); document.features.push(feature);
  }
  await openProjectDashboard(page, document);
  const canvas = page.locator("main.kercad-reference-shell:not([inert]):not([aria-busy='true']) .parametric-viewport > canvas");
  const selectionZoom = page.getByRole("button", { name: kercadTranslate("en", "camera.selection"), exact: true });
  const bounds = async () => {
    const { data, info } = await sharp(await canvas.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const boxes = [
      { left: info.width, top: info.height, right: -1, bottom: -1, count: 0 },
      { left: info.width, top: info.height, right: -1, bottom: -1, count: 0 },
    ];
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const offset = (y * info.width + x) * info.channels;
      const red = data[offset], green = data[offset + 1], blue = data[offset + 2];
      const index = red > 90 && blue > 90 && green < 70 ? 0 : green > 90 && red < 70 && blue < 70 ? 1 : -1;
      if (index < 0) continue;
      const box = boxes[index];
      box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y); box.count++;
    }
    for (const box of boxes) expect(box.count).toBeGreaterThan(30);
    return boxes.flatMap(({ left, top, right, bottom }) => [left, top, right, bottom]);
  };

  for (let opening = 0; opening < 2; opening++) {
    await page.locator(".card-open").filter({ hasText: document.name }).click();
    await expect(canvas).toBeVisible({ timeout: 90_000 });
    await expect(page.locator(".kercad-rebuild-error")).toHaveCount(0);
    await expect(selectionZoom).toBeDisabled();
    await expect(page.locator(".kercad-object-row.selected")).toHaveCount(0);
    await expect(page.locator(".kercad-viewport-context-toolbar")).toHaveCount(0);
    await canvas.screenshot({ path: test.info().outputPath(`opening-${opening}.png`) });
    let fitted: number[] = [];
    await expect(async () => {
      fitted = await bounds();
      expect(await bounds()).toEqual(fitted);
    }).toPass({ timeout: 30_000 });
    await page.getByRole("button", { name: kercadTranslate("en", "camera.fit"), exact: true }).click();
    await expect(async () => {
      const manualFit = await bounds();
      expect(Math.max(...manualFit.map((value, index) => Math.abs(value - fitted[index])))).toBeLessThanOrEqual(2);
    }).toPass({ timeout: 30_000 });
    if (opening === 0) {
      if (await page.locator("main.kercad-reference-shell").evaluate((element) => element.classList.contains("sidebar-hidden"))) {
        await page.getByRole("button", { name: "Show hierarchy", exact: true }).click();
      }
      await page.locator(".kercad-object-select").first().click();
      await expect(selectionZoom).toBeEnabled();
      await page.getByRole("button", { name: "Projects", exact: true }).click();
    }
  }
});
