import { expect, test } from "@playwright/test";
import { downloadGroups, releaseDownloadUrl } from "../../apps/web/src/lib/downloads";

test("downloads provide direct release links with a persistent header and localized navigation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("kercad.locale", "en"));
  await page.goto("/downloads?lang=en");
  await expect(page.getByRole("heading", { level: 1, name: "downloads", exact: true })).toBeVisible();
  const links = page.locator(".downloads-button");
  const files = downloadGroups.flatMap((group) => group.targets.map(({ file }) => file));
  await expect(links).toHaveCount(7);
  for (const [index, file] of files.entries()) await expect(links.nth(index)).toHaveAttribute("href", releaseDownloadUrl(file));
  const header = page.locator(".downloads-page > header");
  await expect(header).toBeVisible();
  await page.locator(".downloads-page").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(async () => (await header.boundingBox())?.y).toBe(0);
  expect(await page.locator(".downloads-page").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Theme and language", exact: true }).click();
  await page.locator(".kercad-header-theme-options button").nth(1).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Español", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "descargas", exact: true })).toBeAttached();
  await expect(links.first()).toHaveAttribute("href", releaseDownloadUrl("windows-x64"));
  await page.goto("/?lang=es");
  const download = page.locator(".about2-flavor").nth(2).locator("a");
  await expect(download).toHaveAttribute("href", "/downloads?lang=es");
  await download.click();
  await expect(page).toHaveURL(/\/downloads\?lang=es$/);
  await expect(page.getByRole("heading", { level: 1, name: "descargas", exact: true })).toBeVisible();
});
