import { expect, test } from "@playwright/test";
import { openProjectDashboard } from "../fixtures/editorBrowserSession";

test.beforeEach(async ({ page }) => {
  await openProjectDashboard(page);
  await page.getByRole("button", { name: /Create new 3D design/ }).click({ timeout: 60_000 });
});

test("supports the core viewport and keyboard flow", async ({ page }) => {
  await expect(page.locator("main.kercad-reference-shell")).toBeVisible();
  await expect(page.locator(".parametric-viewport canvas")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Add shape" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Home view" })).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);

  const opener = page.getByRole("button", { name: "Import", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Import design" });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Choose file" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("navicube faces respond to taps and clicks without confusing them with drags", async ({ page }) => {
  await expect(page.locator("main.kercad-reference-shell")).not.toHaveAttribute("inert", "");
  const cube = page.locator(".view-cube");
  const front = cube.locator(".kercad-navicube-surface.face").filter({ hasText: "FRONT" });
  await expect(front).toBeVisible();
  const center = await front.evaluate((element) => {
    const bounds = element.closest("svg")!.getBoundingClientRect();
    const points = Array.from(element.querySelector("polygon")!.points);
    return {
      x: bounds.left + points.reduce((sum, point) => sum + point.x, 0) / points.length * bounds.width / 82,
      y: bounds.top + points.reduce((sum, point) => sum + point.y, 0) / points.length * bounds.height / 82,
    };
  });
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (touch) await page.touchscreen.tap(center.x, center.y);
  else await page.mouse.click(center.x, center.y);
  await expect(cube.locator(".kercad-navicube-surface.face")).toHaveCount(1);
  await expect(cube.locator(".kercad-navicube-surface.face text")).toHaveText("FRONT");

  const bounds = (await cube.boundingBox())!;
  const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: start.x + 24, y: start.y + 12, id: 1 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 24, start.y + 12, { steps: 5 });
    await page.mouse.up();
  }
  await expect(cube.locator(".kercad-navicube-surface.face")).toHaveCount(3);
  const top = cube.locator(".kercad-navicube-surface.face").filter({ hasText: "TOP" });
  await top.focus();
  await top.press("Enter");
  await expect(cube.locator(".kercad-navicube-surface.face")).toHaveCount(1);
  await expect(cube.locator(".kercad-navicube-surface.face text")).toHaveText("TOP");
});
