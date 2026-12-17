import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  expect,
  test,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";

import { OVERLAY_SET_SETTINGS } from "../config/shared/ipcChannels";
import { mainWindow } from "./mainWindow";
import {
  closeElectronApp,
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
} from "./electronTestHarness";

// The shared harness seeds setup-completed-v2, so no other spec ever sees the
// wizard. It is three components now, which is exactly why it needs covering.
interface Wizard {
  app: ElectronApplication;
  page: Page;
  sandboxDir: string;
}

async function launchWizard(inventory: unknown | null): Promise<Wizard> {
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-setup-"));
  const localAppData = path.join(sandboxDir, "local");
  const userData = path.join(sandboxDir, "user-data");
  const helperDir = path.join(userData, "api-helper");
  fs.mkdirSync(localAppData, { recursive: true });
  fs.mkdirSync(helperDir, { recursive: true });
  const inventoryPath = path.join(helperDir, "inventory.json");
  if (inventory) fs.writeFileSync(inventoryPath, JSON.stringify(inventory));

  const env = { ...process.env } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  env.WFHELPER_DISABLE_KEYBOARD_HOOK = "1";
  env.WFHELPER_DISABLE_DBWIN = "1";
  env.WFHELPER_DISABLE_GAME_MEMORY = "1";
  env.LOCALAPPDATA = localAppData;
  env.APPDATA = path.join(sandboxDir, "roaming");
  env.WFHELPER_USER_DATA = userData;

  const app = await electron.launch({ args: ["--no-sandbox", "--lang=en-US", "."], env });
  const page = await mainWindow(app);
  await expect(page.locator("#app")).toBeVisible({ timeout: 90_000 });
  await page.evaluate(() => localStorage.setItem("app-language", "en"));
  await page.reload();
  await expect(page.locator("#content.setup-active")).toBeVisible({ timeout: 90_000 });
  if (inventory) {
    // The manual source is the only import path that needs no pinned binary.
    await evaluateInMain(
      app,
      ({ dialog }, filePaths) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths });
      },
      [inventoryPath],
    );
  }
  return { app, page, sandboxDir };
}

async function closeWizard(wizard: Wizard | undefined): Promise<void> {
  if (!wizard) return;
  await closeElectronApp(wizard.app, wizard.sandboxDir);
}

test.describe.serial("First-run setup wizard", () => {
  let wizard: Wizard;

  test.beforeAll(async () => {
    wizard = await launchWizard(null);
  });
  test.afterAll(() => closeWizard(wizard));

  test("opens on the appearance step with the sidebar hidden", async () => {
    await expect(wizard.page.locator("#sidebar")).toHaveCount(0);
    await expect(wizard.page.getByRole("heading", { name: "Welcome to WFHelper" })).toBeVisible();
  });

  test("the appearance step renders its controls and its pinned footer", async () => {
    const { page } = wizard;
    await expect(page.getByRole("heading", { name: "App size" })).toBeVisible();
    await expect(page.getByRole("slider", { name: "App size" })).toBeVisible();
    await expect(page.locator("button[aria-pressed]").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
    await expect(page.locator("[data-setup-without-inventory]")).toBeVisible();
    await page.locator("[data-setup-language] button").nth(1).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("app-language"))).toBe("de");
    await page.locator("[data-setup-language] button").first().click();
    await page.screenshot({
      path: test.info().outputPath("welcome-language.png"),
      animations: "disabled",
    });
  });

  test("Next advances to the inventory step and the footer ladder follows", async () => {
    const { page } = wizard;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Choose Inventory Source" })).toBeVisible();
    // Body and footer are two {#if} ladders over the same step; prove both moved.
    await expect(page.getByRole("heading", { name: "App size" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Next", exact: true })).toHaveCount(0);
    await expect(page.locator("[data-setup-without-inventory]")).toBeVisible();
  });

  test("no inventory completes setup, opens World and survives a reload", async () => {
    const { page } = wizard;
    await page.locator('[data-setup-source="none"]').click();
    await page.locator("[data-setup-use-source]").click();
    await expect(page.locator("#sidebar")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-tour-card]")).toHaveCount(0);
    expect(await page.evaluate(() => window.api.getInventoryStatus())).toMatchObject({
      source: "none",
      found: false,
    });
    await expect(page.locator('#sidebar [data-view="world"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.reload();
    await expect(page.locator('#sidebar [data-view="world"]')).toHaveAttribute(
      "aria-current",
      "page",
      { timeout: 30_000 },
    );
    await expect(page.locator("#content.setup-active")).toHaveCount(0);
    await page.locator('#sidebar [data-view="settings"]').click();
    await expect(page.locator('[data-setting="inventory-source"] button').last()).toHaveClass(
      /bg-accent/,
    );
    const hint = page.locator("[data-no-inventory-hint]");
    await expect(hint).toBeVisible();
    expect(await hint.evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(300);
    for (const dismiss of await page.locator("article.pointer-events-auto button").all()) {
      await dismiss.click();
    }
    await page.screenshot({
      path: test.info().outputPath("no-inventory-settings.png"),
      animations: "disabled",
    });
  });
});

test("Settings can disconnect inventory while retaining its file and market access", async () => {
  const harness = await launchElectronTestHarness("wf-no-inventory-settings-", {
    inventory: { Suits: [], RegularCredits: 4200 },
  });
  try {
    const { page } = harness;
    const inventoryPath = path.join(harness.helperDir, "inventory.json");
    const original = fs.readFileSync(inventoryPath, "utf8");
    await expect
      .poll(() => page.evaluate(() => window.api.getInventoryStatus()))
      .toMatchObject({ found: true });
    await page.locator('#sidebar [data-view="settings"]').click();
    await page.locator('[data-setting="inventory-source"] button').last().click();
    await expect
      .poll(() => page.evaluate(() => window.api.getInventoryStatus()))
      .toMatchObject({ source: "none", found: false });
    expect(await page.evaluate(() => window.api.getInventory())).toBeNull();
    expect(fs.readFileSync(inventoryPath, "utf8")).toBe(original);
    await page.locator('#sidebar [data-view="market"]').click();
    await expect(page.locator('#sidebar [data-view="market"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator("#content.setup-active")).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#sidebar [data-view="world"]')).toHaveAttribute(
      "aria-current",
      "page",
      { timeout: 30_000 },
    );
    expect(await page.evaluate(() => window.api.getInventory())).toBeNull();
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("Settings exports the loaded inventory as indented JSON", async () => {
  const inventory = { Suits: [], MiscItems: [{ ItemType: "/Lotus/Types/Items/MiscItems/Forma" }] };
  const harness = await launchElectronTestHarness("wf-inventory-export-", { inventory });
  try {
    const { app, page, sandboxDir } = harness;
    const target = path.join(sandboxDir, "readable-inventory.json");
    await evaluateInMain(
      app,
      ({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath,
        })) as unknown as typeof dialog.showSaveDialog;
      },
      target,
    );
    await page.locator('#sidebar [data-view="settings"]').click();
    const exportButton = page.locator("[data-inventory-export]");
    await expect(exportButton).toBeEnabled();
    await exportButton.click();
    await expect.poll(() => fs.existsSync(target)).toBe(true);
    expect(fs.readFileSync(target, "utf8")).toBe(JSON.stringify(inventory, null, 2));
    await expect(page.locator("[data-settings-status]")).toContainText(target);
    await page.locator('[data-setting="inventory-export"]').screenshot({
      path: test.info().outputPath("inventory-export.png"),
    });
  } finally {
    await closeElectronTestHarness(harness);
  }
});

// Drags are clamped to the placement area, so a dummy that starts against an
// edge cannot travel further that way and the move reads as no move.
async function dragDummy(page: Page, key: string): Promise<number> {
  const dummy = page.locator(`[data-placement-dummy="${key}"]`);
  const before = await dummy.boundingBox();
  expect(before).not.toBeNull();
  const area = await dummy.evaluate((el) => {
    const rect = el.parentElement!.getBoundingClientRect();
    return { x: rect.x, width: rect.width };
  });
  const dx = before!.x + before!.width / 2 < area.x + area.width / 2 ? 60 : -60;
  await page.mouse.move(before!.x + before!.width / 2, before!.y + 8);
  await page.mouse.down();
  await page.mouse.move(before!.x + before!.width / 2 + dx, before!.y + 48, { steps: 8 });
  await page.mouse.up();
  const after = await dummy.boundingBox();
  expect(Math.sign(after!.x - before!.x)).toBe(Math.sign(dx));
  return dx;
}

test.describe.serial("Setup overlay placement step", () => {
  let wizard: Wizard;

  test.beforeAll(async () => {
    // Loading inventory calls finish(), which jumps straight to the placement step.
    wizard = await launchWizard({ Suits: [] });
    const { page } = wizard;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Import inventory JSON" }).click();
    await page.getByRole("button", { name: "Import JSON", exact: true }).click();
  });
  test.afterAll(() => closeWizard(wizard));

  test("shows a draggable dummy for every overlay and a size slider", async () => {
    const { page } = wizard;
    await expect(page.locator("[data-placement-dummy]").first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("slider")).toBeVisible();
    await expect(page.getByText("1 / 5")).toBeVisible();
  });

  test("dragging a dummy moves it", async () => {
    await dragDummy(wizard.page, "reward");
  });

  test("the sub-wizard walks its five overlays, ending on the trade toast", async () => {
    const { page } = wizard;
    for (const step of ["2 / 5", "3 / 5", "4 / 5", "5 / 5"]) {
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(page.getByText(step)).toBeVisible();
    }
    await expect(page.locator('[data-placement-step="tradeNotification"]')).toBeVisible();
    // The toast has a fixed size, so its step offers no size slider.
    await expect(page.getByRole("slider")).toHaveCount(0);
    expect(
      (await page.evaluate(() => window.api.getOverlaySettings())).overlayWindowBounds
        .tradeNotification,
    ).toBeUndefined();
    await dragDummy(page, "tradeNotification");
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.api.getOverlaySettings())).overlayWindowBounds
            .tradeNotification,
      )
      .toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await expect(page.locator("#sidebar")).toBeVisible({ timeout: 30_000 });
  });
});

test("Settings saves the PC performance profile and recommends one for this PC", async () => {
  const harness = await launchElectronTestHarness("wf-scan-profile-");
  try {
    const { page } = harness;
    await page.locator('#sidebar [data-view="settings"]').click();
    const row = page.locator('[data-setting="scan-profile"]');
    await expect(row.locator('[data-segment-value="high"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator("[data-scan-profile-this-pc]")).toContainText("Recommended:");

    await row.locator('[data-segment-value="low"]').click();
    await expect(row.locator('[data-segment-value="low"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-scan-profile-desc]")).toContainText("four times");
    await expect
      .poll(async () => (await page.evaluate(() => window.api.getOverlaySettings())).scanProfile)
      .toBe("low");
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: test.info().outputPath("scan-profile.png"),
    });

    // A save main rejects puts the saved profile back, and picking it again retries.
    await evaluateInMain(
      harness.app,
      ({ ipcMain }, channel) => {
        const scope = globalThis as unknown as { rejectedScanSaves: number };
        scope.rejectedScanSaves = 0;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => {
          scope.rejectedScanSaves += 1;
          throw new Error("save rejected");
        });
      },
      OVERLAY_SET_SETTINGS,
    );
    const rejectedSaves = () =>
      evaluateInMain(harness.app, () => {
        return (globalThis as unknown as { rejectedScanSaves: number }).rejectedScanSaves;
      });
    const balanced = row.locator('[data-segment-value="balanced"]');
    await balanced.click();
    await expect.poll(rejectedSaves).toBe(1);
    await expect(row.locator('[data-segment-value="low"]')).toHaveAttribute("aria-pressed", "true");
    await expect(balanced).toHaveAttribute("aria-pressed", "false");
    await balanced.click();
    await expect.poll(rejectedSaves).toBe(2);

    // Saves that take a while and echo the payload back, like main does. The first
    // `okSaves` succeed and the rest are rejected. `done` counts replies sent.
    await evaluateInMain(
      harness.app,
      ({ ipcMain }, channel) => {
        const scope = globalThis as unknown as {
          scanSaves: { sent: string[]; done: number; delayMs: number; okSaves: number };
        };
        scope.scanSaves = { sent: [], done: 0, delayMs: 0, okSaves: Infinity };
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (_event, payload: { scanProfile: string }) => {
          const saves = scope.scanSaves;
          saves.sent.push(payload.scanProfile);
          const nth = saves.sent.length;
          await new Promise((resolve) => setTimeout(resolve, saves.delayMs));
          saves.done += 1;
          if (nth > saves.okSaves) throw new Error("save rejected");
          return { ...payload };
        });
      },
      OVERLAY_SET_SETTINGS,
    );
    const configureSaves = (delayMs: number, okSaves: number) =>
      evaluateInMain(
        harness.app,
        (_modules, config) => {
          const scope = globalThis as unknown as {
            scanSaves: { sent: string[]; done: number; delayMs: number; okSaves: number };
          };
          scope.scanSaves = { sent: [], done: 0, delayMs: config.delayMs, okSaves: config.okSaves };
        },
        { delayMs, okSaves },
      );
    const sentProfiles = () =>
      evaluateInMain(harness.app, () => {
        const saves = (globalThis as unknown as { scanSaves: { sent: string[]; done: number } })
          .scanSaves;
        return { sent: [...saves.sent], done: saves.done };
      });
    // Every save sent has been answered, so the next case starts from a quiet app.
    const settled = async () => {
      const { sent, done } = await sentProfiles();
      return sent.length === done ? sent : null;
    };
    const pressed = (value: string) =>
      expect(row.locator(`[data-segment-value="${value}"]`)).toHaveAttribute(
        "aria-pressed",
        "true",
      );

    // Rapid reversal: the control returns to the profile it started on before the
    // first save lands, and the last click is still the one that gets saved.
    await configureSaves(400, 1000);
    await balanced.click();
    await row.locator('[data-segment-value="low"]').click();
    await pressed("low");
    await expect.poll(async () => (await settled())?.at(-1)).toBe("low");
    await pressed("low");
    await expect(row.locator('[data-segment-value="balanced"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // A save that succeeds followed by one that fails leaves the control on the
    // profile main kept, not on the older stored one.
    await configureSaves(400, 1);
    await balanced.click();
    await row.locator('[data-segment-value="high"]').click();
    await expect.poll(async () => (await settled())?.length).toBe(2);
    await pressed("balanced");
    await expect(row.locator('[data-segment-value="high"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(row.locator('[data-segment-value="low"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Another setting saved between profile clicks sends a whole-form snapshot. The
    // last click must still be what main ends up with, and what the control shows.
    await configureSaves(400, 1000);
    const trackArbi = page.locator("label", { hasText: "Track arbitration and Profit-Taker runs" });
    await row.locator('[data-segment-value="low"]').click();
    await trackArbi.locator("input").click();
    await row.locator('[data-segment-value="high"]').click();
    await trackArbi.locator("input").click();
    await row.locator('[data-segment-value="low"]').click();
    await expect.poll(async () => (await settled())?.length).toBeGreaterThanOrEqual(1);
    // The queue sends the next save right after a reply, so let it run dry.
    await page.waitForTimeout(800);
    await expect.poll(async () => (await settled())?.at(-1)).toBe("low");
    await pressed("low");
    await expect(row.locator('[data-segment-value="high"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Reset Defaults moves the form to High before anything is saved. When that save
    // fails, the row goes back to the profile main kept, and High can be picked again.
    await configureSaves(0, 1000);
    await row.locator('[data-segment-value="high"]').click();
    await row.locator('[data-segment-value="low"]').click();
    await expect.poll(async () => (await settled())?.at(-1)).toBe("low");
    await pressed("low");
    await configureSaves(0, 0);
    await page.locator("[data-settings-reset]").click();
    await expect.poll(async () => (await settled())?.length).toBeGreaterThanOrEqual(1);
    await pressed("low");
    await configureSaves(0, 1000);
    await row.locator('[data-segment-value="high"]').click();
    await expect.poll(async () => (await settled())?.at(-1)).toBe("high");
    await pressed("high");
  } finally {
    await closeElectronTestHarness(harness);
  }
});
