import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { createStarterDocument } from "../../apps/web/src/lib/parametricDocument";
import { openProjectDashboard } from "../fixtures/editorBrowserSession";

test("keeps SVG export open while toggling faces and clears them after downloading", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const document = createStarterDocument();
  document.name = "SVG face selection";
  document.objects[0].color = "#d41721";
  await openProjectDashboard(page, document);
  await page.locator(".card-open").filter({ hasText: document.name }).click();
  await expect(page.locator("main.kercad-reference-shell")).not.toHaveAttribute("inert", "", { timeout: 60_000 });
  await page.getByRole("button", { name: "Home view", exact: true }).click();
  // Locate the actual body instead of assuming a particular camera zoom or fit.
  const facePoints = async () => {
    const sidebar = await page.locator(".kercad-model-sidebar").boundingBox();
    const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const rows = new Uint32Array(info.height), columns = new Uint32Array(info.width);
    for (let y = 200; y < info.height - 100; y++) for (let x = 120; x < (sidebar?.x ?? info.width) - 20; x++) {
      const i = (y * info.width + x) * info.channels;
      if (data[i] > 70 && data[i] > data[i + 1] * 2 && data[i] > data[i + 2] * 2) { rows[y]++; columns[x]++; }
    }
    const xs = Array.from(columns.keys()).filter((x) => columns[x] > 20), ys = Array.from(rows.keys()).filter((y) => rows[y] > 20);
    expect(xs.length).toBeGreaterThan(40); expect(ys.length).toBeGreaterThan(40);
    const left = xs[0], top = ys[0], width = xs.at(-1)! - left, height = ys.at(-1)! - top;
    return { top: { x: left + width * .5, y: top + height * .23 }, right: { x: left + width * .75, y: top + height * .6 } };
  };
  let points: Awaited<ReturnType<typeof facePoints>>;
  await expect(async () => {
    const before = await facePoints();
    await page.waitForTimeout(100);
    points = await facePoints();
    expect(Math.hypot(points.top.x - before.top.x, points.top.y - before.top.y, points.right.x - before.right.x, points.right.y - before.right.y)).toBeLessThan(1);
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const card = page.getByRole("group", { name: "SVG", exact: true });
  const picker = card.getByRole("button", { name: /Select faces/ });
  await picker.click();
  await expect(card).toBeVisible();
  await page.mouse.click(points!.top.x, points!.top.y);
  await expect(picker).toHaveText("Select faces (1)");
  await page.mouse.click(points!.right.x, points!.right.y);
  await expect(picker).toHaveText("Select faces (2)");
  await page.mouse.click(points!.top.x, points!.top.y);
  await expect(picker).toHaveText("Select faces (1)");
  await page.mouse.click(points!.right.x, points!.right.y);
  await expect(picker).toHaveText("Select faces");
  await expect(card.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await page.mouse.click(points!.top.x, points!.top.y);
  await page.mouse.click(points!.right.x, points!.right.y);
  await expect(picker).toHaveText("Select faces (2)");
  const download = page.waitForEvent("download");
  await card.getByRole("button", { name: "Export", exact: true }).click();
  await download;
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(picker).toHaveText("Select faces");
  await expect(card.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
});

test("exports the current unsaved sketch and the selected saved sketch as SVG", async ({ page }) => {
  await openProjectDashboard(page);
  await page.evaluate(() => localStorage.setItem("kercad.sketch-getting-started.v1.dismissed", "true"));
  await page.getByRole("button", { name: /Create new 3D design/ }).click({ timeout: 60_000 });
  await expect(page.locator("main.kercad-reference-shell")).not.toHaveAttribute("inert", "", { timeout: 60_000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const card = page.getByRole("group", { name: "SVG", exact: true });
  await expect(card.locator("strong")).toHaveText("SVG");
  const picker = card.getByRole("button", { name: "Select faces", exact: true });
  expect((await picker.boundingBox())!.x).toBeLessThan((await card.getByRole("button", { name: "Export", exact: true }).boundingBox())!.x);
  await expect(card.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  const stl = page.getByRole("group", { name: "STL model", exact: true });
  expect((await card.boundingBox())!.y).toBeGreaterThan((await stl.boundingBox())!.y);
  await page.locator(".kercad-export-panel").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Create sketch", exact: true }).click();
  await expect(page.locator(".sketch-import-section")).toContainText("Manage");
  await page.locator('input[accept=".svg,image/svg+xml"]').setInputFiles({
    name: "profile.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>'),
  });
  await expect(page.locator(".kercad-reference-toast")).toContainText(/imported/i);
  const downloadCurrent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export sketch as SVG", exact: true }).click();
  const current = await downloadCurrent;
  expect(current.suggestedFilename()).toMatch(/\.svg$/);
  const content = await readFile((await current.path())!, "utf8");
  expect(content).toContain('width="20mm" height="10mm"');
  expect(content.match(/<path /g)).toHaveLength(1);
  expect(content).toContain(' Z"');
  await expect(page.getByRole("button", { name: "Save sketch", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save sketch", exact: true }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(card.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
  const downloadSaved = page.waitForEvent("download");
  await card.getByRole("button", { name: "Export", exact: true }).click();
  const savedContent = await readFile((await (await downloadSaved).path())!, "utf8");
  const geometryOnly = (svg: string) => svg.replace(/<title>.*?<\/title>/, "").replace(/fill="#[0-9a-f]+"/gi, "");
  expect(savedContent).toContain('stroke="none" fill-rule="evenodd"');
  expect(geometryOnly(savedContent)).toBe(geometryOnly(content));
});
