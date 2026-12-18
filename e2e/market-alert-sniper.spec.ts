import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";

const WHISPER =
  '/w TennoSeller Hi! I want to buy: "Torid Visi-satiata" for 15 platinum. (warframe.market via WFHelper)';

function seededHit(
  id: string,
  at: string,
  whisper?: string,
  sellerStatus = "online",
): Record<string, unknown> {
  return {
    id,
    ruleId: "seed-rule",
    ruleName: "Seeded Rule",
    at,
    kind: "riven",
    title: "Riven: Seeded Rule",
    detail: `seeded ${id}`,
    url: `https://warframe.market/auction/${id}`,
    platinum: 15,
    seller: "TennoSeller",
    sellerStatus,
    ...(whisper ? { whisper } : {}),
  };
}

const FILLER_COUNT = 58;
// Enough rows that the oldest one starts below the fold. Stored newest first;
// "old" predates the whisper field and is the only ingame seller.
const FILLER_HITS = Array.from({ length: FILLER_COUNT }, (_, index) =>
  seededHit(
    `filler-${String(index).padStart(2, "0")}`,
    new Date(Date.UTC(2026, 11, 12, 9, 59) - index * 60_000).toISOString(),
  ),
);
const SEEDED_HITS = {
  schema: 1,
  hits: [
    seededHit("fresh", "2026-12-12T10:00:00.000Z", WHISPER),
    ...FILLER_HITS,
    seededHit("old", "2026-12-11T09:00:00.000Z", undefined, "ingame"),
  ],
};
const SEEDED_COUNT = SEEDED_HITS.hits.length;

async function expectAlertsTab(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Market Alerts" })).toBeVisible();
  await expect(page.locator("[data-alert-hit]")).toHaveCount(SEEDED_COUNT, { timeout: 30_000 });
}

async function openAlerts(page: Page): Promise<void> {
  await openView(page, "market");
  await page.locator('#content [data-tour-tab="alerts"]').first().click();
  await expectAlertsTab(page);
}

test.describe("Riven sniper", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-riven-sniper-", {
      userDataFiles: { "market-alert-hits.json": SEEDED_HITS },
    });
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("the Rivens tab opens Market Alerts", async () => {
    await openView(page, "rivens");
    const tab = page.locator('[data-tour="riven-view-tabs"] [data-tour-tab="sniper"]');
    await expect(tab).toHaveText("Riven Sniper");
    await page.screenshot({ path: test.info().outputPath("rivens-tabs.png") });
    await tab.click();
    await expectAlertsTab(page);
    await page.screenshot({ path: test.info().outputPath("sniper-alerts.png") });
  });

  test("only hits with a whisper offer Copy whisper, and it copies that text", async () => {
    await openAlerts(page);
    const fresh = page.locator('[data-alert-hit="fresh"]');
    const old = page.locator('[data-alert-hit="old"]');
    await expect(fresh.locator("[data-alert-copy-whisper]")).toHaveText("Copy whisper");
    await expect(old.locator("[data-alert-copy-whisper]")).toHaveCount(0);

    await fresh.locator("[data-alert-copy-whisper]").click();
    await expect(page.getByText("Whisper copied.", { exact: false }).first()).toBeVisible();
    const copied = await harness.app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toBe(WHISPER);
    await page.screenshot({ path: test.info().outputPath("copy-whisper.png") });
  });

  test("a notification click brings the hit into view and highlights it", async () => {
    await openAlerts(page);
    const old = page.locator('[data-alert-hit="old"]');
    await expect(old).not.toBeInViewport();
    await openView(page, "dashboard");
    await harness.app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("market-alerts:focus-hit", "old");
      }
    });
    await expectAlertsTab(page);
    await expect(old).toHaveAttribute("data-alert-hit-highlighted", "true");
    await expect(old).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("focus-hit.png") });
    // The highlight fades so the row reads like the others again.
    await expect(old).not.toHaveAttribute("data-alert-hit-highlighted", "true", {
      timeout: 10_000,
    });
  });

  test("a notification click resets a seller filter that hides the hit", async () => {
    await openAlerts(page);
    const filter = page.locator("[data-alert-hit-seller-filter]");
    const old = page.locator('[data-alert-hit="old"]');
    await filter.selectOption("online");
    await expect(old).toHaveCount(0);
    await expect(filter).toHaveValue("online");

    await harness.app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("market-alerts:focus-hit", "old");
      }
    });
    await expect(filter).toHaveValue("all");
    await expect(old).toHaveAttribute("data-alert-hit-highlighted", "true");
    await expect(old).toBeInViewport();
  });

  test("a notification click for a hit that left the history says so and clears it", async () => {
    await openView(page, "dashboard");
    await harness.app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("market-alerts:focus-hit", "ghost");
      }
    });
    await expectAlertsTab(page);
    await expect(
      page.getByText("That hit is no longer in the alert history.", { exact: false }),
    ).toBeVisible();
    await expect(page.locator("[data-alert-hit-highlighted]")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("hit-gone.png") });
  });

  test("the click action setting defaults to open and keeps copy", async () => {
    await page.locator('#sidebar [data-view="settings"]').click();
    await page.locator('[data-tour-tab="notifications"]').click();
    const row = page.locator('[data-setting="market-alert-click-action"]');
    await row.scrollIntoViewIfNeeded();
    await expect(row).toContainText("Open hit in Market Alerts");
    await expect(row.getByRole("button", { name: "Open hit in Market Alerts" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await row.getByRole("button", { name: "Copy whisper to clipboard" }).click();
    await page.screenshot({ path: test.info().outputPath("setting.png") });

    // Settings autosave; give the save a moment before reloading, as the beta setting spec does.
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForSelector("#sidebar");
    await page.locator('#sidebar [data-view="settings"]').click();
    await page.locator('[data-tour-tab="notifications"]').click();
    await expect(
      page
        .locator('[data-setting="market-alert-click-action"]')
        .getByRole("button", { name: "Copy whisper to clipboard" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("Riven sniper with the Market tab hidden", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-riven-sniper-hidden-", {
      userDataFiles: { "market-alert-hits.json": SEEDED_HITS },
      storage: { wf_tab_visible_market: "0" },
    });
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("the Rivens view offers no sniper tab", async () => {
    await expect(page.locator('#sidebar [data-view="market"]')).toHaveCount(0);
    await openView(page, "rivens");
    const tabs = page.locator('[data-tour="riven-view-tabs"]');
    await expect(tabs.locator('[data-tour-tab="finder"]')).toBeVisible();
    await expect(tabs.locator('[data-tour-tab="sniper"]')).toHaveCount(0);
  });

  test("a notification click warns instead of leaving the app off Market silently", async () => {
    await openView(page, "rivens");
    await harness.app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("market-alerts:focus-hit", "old");
      }
    });
    await expect(page.getByText("The Market tab is hidden.", { exact: false })).toBeVisible();
    await expect(page.locator('#sidebar [data-view="rivens"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("heading", { name: "Market Alerts" })).toHaveCount(0);
  });
});
