import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { createEmptyChallenge } from "../../apps/web/src/lib/challengeLibrary";
import { createStarterDocument } from "../../apps/web/src/lib/parametricDocument";
import { openProjectDashboard } from "../fixtures/editorBrowserSession";

test("challenge editing, progress saves and ZIP exports never retain the author's canvas", async ({ page }) => {
  test.setTimeout(180_000);
  const legacy = { ...createEmptyChallenge(), title: "Tutorial privacy", workspaceDocument: createStarterDocument() };
  const showHierarchy = async () => {
    const editor = page.locator("main.kercad-reference-shell");
    // The pre-hydration shell has no inert attribute either. Wait positively
    // for a mounted control inside the fully loaded, interactive editor.
    const sidebarControl = page.locator("main.kercad-reference-shell:not([inert]):not([aria-busy='true']) .kercad-sidebar-mode-control");
    await expect(sidebarControl).toBeVisible({ timeout: 60_000 });
    if (await editor.evaluate((element) => element.classList.contains("sidebar-hidden"))) {
      // The challenge author panel overlaps this control on narrow screens.
      // Use its keyboard action to inspect the canvas without moving the panel.
      await sidebarControl.press("Enter");
    }
    await expect(editor).toHaveClass(/sidebar-normal/);
  };
  await openProjectDashboard(page);
  await expect(page.getByRole("button", { name: /Create new 3D design/ })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).map((database) => database.name)), { timeout: 60_000 }).toContain("kercad.challenge-library");
  await page.evaluate((challenge) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("kercad.challenge-library", 2);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("challenges", "readwrite");
      transaction.objectStore("challenges").put(challenge);
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }), legacy);
  await page.reload();
  await page.getByRole("button", { name: "Challenges", exact: true }).click();
  const card = page.locator(".kercad-challenge-card").filter({ hasText: legacy.title });
  await expect(card).toBeVisible();
  const readStored = () => page.evaluate((id) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const request = indexedDB.open("kercad.challenge-library", 2);
    request.onsuccess = () => {
      const database = request.result;
      const get = database.transaction("challenges").objectStore("challenges").get(id);
      get.onsuccess = () => { database.close(); resolve(get.result); };
      get.onerror = () => reject(get.error);
    };
    request.onerror = () => reject(request.error);
  }), legacy.id);
  expect(await readStored()).not.toHaveProperty("workspaceDocument");
  await card.getByRole("button", { name: /^Edit / }).click();
  await showHierarchy();
  await expect(page.locator(".kercad-object-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Add shape", exact: true }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".kercad-operation-select").filter({ hasText: "Box" })).toBeVisible();
  if (await page.evaluate(() => matchMedia("(max-width: 980px)").matches)) {
    await page.locator(".kercad-sidebar-mode-control").press("Enter");
    await page.locator(".kercad-sidebar-mode-control").press("Enter");
    await expect(page.locator("main.kercad-reference-shell")).toHaveClass(/sidebar-hidden/);
  }
  await page.getByRole("button", { name: "Save progress", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save progress", exact: true })).toBeEnabled();
  const saved = await readStored();
  expect(saved).not.toHaveProperty("workspaceDocument");
  expect(saved.steps).toEqual(legacy.steps);
  await page.locator(".kercad-challenge-author").getByRole("button", { name: "Next", exact: true }).click();
  await page.locator(".kercad-challenge-author").getByRole("button", { name: "Finish", exact: true }).click();
  await expect(card).toBeVisible();
  const downloading = page.waitForEvent("download");
  await card.getByRole("button", { name: /^Export / }).click();
  const zip = unzipSync(await readFile((await (await downloading).path())!));
  expect(Object.keys(zip)).toEqual(["challenge.json"]);
  expect(JSON.parse(strFromU8(zip["challenge.json"]))).not.toHaveProperty("workspace");
  await card.getByRole("button", { name: /^Edit / }).click();
  await showHierarchy();
  await expect(page.locator(".kercad-object-row")).toHaveCount(0);
});
