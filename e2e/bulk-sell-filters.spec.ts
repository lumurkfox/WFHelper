import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { patchWfmPublicFixture, stubWfmPublicGet } from "./wfmPublicStub";

// Akbronco Prime reserves two built Bronco Primes, so three receivers leave one
// the queue is allowed to offer.
const RECEIVER = "/Lotus/Types/Recipes/Weapons/WeaponParts/BroncoPrimeReceiver";

function inventory(): unknown {
  return { Suits: [], MiscItems: [{ ItemType: RECEIVER, ItemCount: 3 }] };
}

test.describe("Bulk sell filters", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-bulk-sell-filters-", {
      entryPoint: path.resolve("e2e/scenarios/bulk-sell-catalog.cjs"),
      inventory: inventory(),
      onPage: async (page) => {
        await page.addInitScript(() => {
          window.fetch = async () =>
            new Response(JSON.stringify({ error: "Fixture price unavailable" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            });
        });
      },
    });
    await stubWfmPublicGet(harness.app, { ordersOffline: true, ordersHeld: true });
    page = harness.page;
    await openView(page, "inventory");
    await page.locator('[data-tour-tab="all_parts"]').click();
    await expect(page.locator(`[data-inventory-card="${RECEIVER}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await page.locator("[data-inventory-select-toggle]").click();
    await expect(page.locator("[data-inventory-select-all]")).toBeEnabled();
    await page.locator("[data-inventory-select-all]").click();
    await page.locator("[data-bulk-sell-open]").click();
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("shows progress and a Stop button while prices load", async () => {
    if (!harness) throw new Error("Electron test harness was not initialized");
    const bar = page.locator("[data-workbench-strategy]");
    const progress = bar.locator("[data-workbench-price-progress]");
    const stop = bar.locator("[data-workbench-price-stop]");

    try {
      await expect(progress).toHaveAttribute("data-workbench-price-progress", "0/1", {
        timeout: 30_000,
      });
      await expect(progress).toBeVisible();
      await expect(progress).toHaveText("Prices checked: 0 of 1 item");
      await expect(stop).toBeVisible();
      await expect(page.locator("[data-workbench-load-market]")).toHaveCount(0);
      const row = page.locator("[data-workbench-row]");
      await expect(row.getByText("Checking price...", { exact: true })).toBeVisible();
      await expect(row).not.toContainText("no listing data loaded");
      await expect(row).not.toContainText("no market data");
      const footer = page.locator("[data-workbench-footer]");
      await expect(footer.locator("[data-workbench-unpriced]")).toHaveCount(0);
      const reason = footer.locator('[data-workbench-blocked-reason="signed-out"]');
      await expect(reason).toBeVisible();
      await expect(reason).toContainText("Sign in to warframe.market to list");
      await page.screenshot({ path: test.info().outputPath("bulk-sell-loading.png") });
      await footer.screenshot({ path: test.info().outputPath("bulk-sell-loading-footer.png") });
      await stop.click();
    } finally {
      await patchWfmPublicFixture(harness.app, { ordersOffline: true, ordersHeld: false });
    }

    await expect(stop).toHaveCount(0);
  });

  test("the queue toolbar offers plat bounds, a listing filter and bulk ticks", async () => {
    const more = page.locator("[data-workbench-more-filters]");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    const min = page.locator("[data-workbench-min-plat]");
    await expect(min).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-workbench-max-plat]")).toBeVisible();
    await expect(page.locator("[data-workbench-listed]")).toBeVisible();
    await expect(page.locator("[data-workbench-select-all]")).toBeVisible();
    await expect(page.locator("[data-workbench-select-none]")).toBeVisible();
    await expect(page.locator("[data-workbench-select-invert]")).toBeVisible();
    const footer = page.locator("[data-workbench-footer]");
    await expect(footer.locator("[data-workbench-totals]")).toHaveCount(0);
    const reason = footer.locator('[data-workbench-blocked-reason="signed-out"]');
    await expect(reason).toContainText("Sign in to warframe.market to list");
    await expect(reason.locator('button[data-workbench-blocked-action="signin"]')).toBeVisible();
    await expect(page.locator("[data-workbench-preview-btn]")).toHaveCount(0);

    // The bar renders whether or not the queue found a sellable row, so the
    // labels are asserted as translated text rather than as raw message keys.
    for (const selector of [
      "[data-workbench-select-all]",
      "[data-workbench-select-none]",
      "[data-workbench-select-invert]",
    ]) {
      expect(await page.locator(selector).innerText()).not.toContain("workbench.");
    }
    expect(await min.getAttribute("placeholder")).not.toContain("workbench.");

    await page.screenshot({ path: test.info().outputPath("bulk-sell-toolbar.png") });
    await more.click();
  });

  test("offers to load missing prices after the automatic load fails", async () => {
    const bar = page.locator("[data-workbench-strategy]");
    const loadMarket = bar.locator("[data-workbench-load-market]");
    await expect(loadMarket).toBeVisible({ timeout: 30_000 });
    await expect(loadMarket).toHaveText("Load missing prices (1)");
    await expect(page.locator("[data-workbench-price-failed]")).toContainText(
      "1 item has no market data and stays unlisted",
    );
    await expect(bar.locator("[data-workbench-price-progress]")).toHaveAttribute(
      "data-workbench-price-progress",
      "1/1",
    );
    await expect(page.locator("[data-workbench-apply-strategy]")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("bulk-sell-load-missing.png") });
  });

  test("a plat bound hides the rows whose price is not loaded yet", async () => {
    const rows = page.locator("[data-workbench-row]");
    // The queue fills after the safety snapshot lands, so wait for the row
    // instead of counting a list that has not been built yet.
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });
    const before = await rows.count();

    await page.locator("[data-workbench-more-filters]").click();
    await page.locator("[data-workbench-min-plat]").fill("5");
    await expect(page.locator("[data-workbench-no-price-hidden]")).toBeVisible();
    await expect(rows).toHaveCount(0);

    await page.locator("[data-workbench-min-plat]").fill("");
    await expect(rows).toHaveCount(before);
    await expect(page.locator("[data-workbench-no-price-hidden]")).toHaveCount(0);
  });
});
