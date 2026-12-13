import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";

// Akbronco Prime reserves two built Bronco Primes, so three receivers leave one
// the queue is allowed to offer.
const RECEIVER = "/Lotus/Types/Recipes/Weapons/WeaponParts/BroncoPrimeReceiver";

function inventory(): unknown {
  return { Suits: [], MiscItems: [{ ItemType: RECEIVER, ItemCount: 3 }] };
}

async function launchPriceGuards(env: Record<string, string> = {}) {
  const pricePath = "/v1/prices/bronco_prime_receiver";
  let price: string;
  return launchElectronTestHarness("wfh-bulk-sell-guards-", {
    env,
    entryPoint: path.resolve("e2e/scenarios/bulk-sell-guards.cjs"),
    inventory: inventory(),
    onApp: async (app) => {
      price = await evaluateInMain(
        app,
        async (_, pathname) => {
          const response = await fetch(`https://bulk-sell.invalid${pathname}`);
          return response.text();
        },
        pricePath,
      );
    },
    onPage: async (page) => {
      // The renderer uses the backend origin compiled into the build.
      await page.addInitScript(
        ({ pricePath, price }) => {
          window.fetch = async (input) => {
            const url = new URL(input instanceof Request ? input.url : input, location.href);
            return url.pathname === pricePath && !url.search
              ? new Response(price, { headers: { "Content-Type": "application/json" } })
              : Response.json({ error: "Fixture price unavailable" }, { status: 503 });
          };
        },
        { pricePath, price },
      );
    },
  });
}

async function openQueue(page: Page) {
  await openView(page, "inventory");
  await page.locator('[data-tour-tab="all_parts"]').click();
  await expect(page.locator(`[data-inventory-card="${RECEIVER}"]`)).toBeVisible({
    timeout: 30_000,
  });
  await page.locator("[data-inventory-select-toggle]").click();
  await expect(page.locator("[data-inventory-select-all]")).toBeEnabled();
  await page.locator("[data-inventory-select-all]").click();
  await page.locator("[data-bulk-sell-open]").click();
  const row = page.locator("[data-workbench-row]");
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

async function openPricedQueue(page: Page) {
  const row = await openQueue(page);

  await expect(row.getByText(/^59p \(\d+%\)/)).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText("48h avg sale 150p", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

test.describe("Bulk sell price guards", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchPriceGuards();
    page = harness.page;
    await openPricedQueue(page);
    await expect(page.locator("[data-workbench-load-market]")).toHaveCount(0);
    await expect(page.locator("[data-workbench-apply-strategy]")).toHaveCount(0);
    await expect(page.locator("[data-workbench-price-progress]")).toHaveAttribute(
      "data-workbench-price-progress",
      "1/1",
    );
    await page.screenshot({ path: test.info().outputPath("bulk-sell-auto-priced.png") });
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  async function expectSignInRequired() {
    const hint = page.locator("[data-workbench-signin-hint]");
    await expect(hint).toBeVisible();
    const execute = page.locator("[data-workbench-execute]");
    await expect(execute).toBeDisabled();
    await expect(execute).toHaveAttribute("title", (await hint.innerText()).trim());
  }

  test("ignores the 1p listing and holds the 59p suggestion below recent sales", async () => {
    const row = page.locator("[data-workbench-row]");
    await expect(row.getByText("ignored 1 listing at 1p", { exact: true })).toBeVisible();
    await expect(row.getByText("far below recent sales")).toBeVisible();
    const footer = page.locator("[data-workbench-footer]");
    await expect(footer.locator("[data-workbench-held]")).toBeVisible();
    await expect(footer.locator("[data-workbench-totals]")).toHaveCount(0);
    await expectSignInRequired();
    const reason = footer.locator('[data-workbench-blocked-reason="signed-out"]');
    await expect(reason).toContainText("Sign in to warframe.market to list");
    await expect(reason.locator('button[data-workbench-blocked-action="signin"]')).toBeVisible();
    await expect(page.locator("[data-workbench-preview-btn]")).toHaveCount(0);
    await footer.screenshot({ path: test.info().outputPath("bulk-sell-signed-out-footer.png") });
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-held-row.png") });
  });

  test("confirming the price adds the held row to totals", async () => {
    await expect(page.locator("[data-workbench-held]")).toBeVisible();
    await page.locator("[data-workbench-confirm-sales]").check();
    const footer = page.locator("[data-workbench-footer]");
    await expect(footer.locator("[data-workbench-held]")).toHaveCount(0);
    await expect(footer.locator("[data-workbench-totals]")).toHaveText(
      "1 new · 1 item · 59p total",
    );
    await expectSignInRequired();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-confirmed-row.png") });
  });

  test("setting each price guard to zero disables it", async () => {
    await page.locator("[data-workbench-confirm-sales]").uncheck();
    const held = page.locator("[data-workbench-held]");
    await expect(held).toBeVisible();
    const guards = page.getByRole("group", { name: /price guards/i });
    const outlier = guards.locator("[data-workbench-outlier-percent]");
    const floor = guards.locator("[data-workbench-sales-floor-percent]");
    await expect(outlier).toHaveValue("40");
    await expect(floor).toHaveValue("60");
    await guards.screenshot({ path: test.info().outputPath("bulk-sell-price-guards.png") });

    await floor.fill("0");
    await expect(held).toHaveCount(0);
    await expect(page.locator("[data-workbench-totals]")).toHaveText("1 new · 1 item · 59p total");
    await outlier.fill("0");
    const row = page.locator("[data-workbench-row]");
    await expect(row.getByText(/^1p \(\d+%\)/)).toBeVisible();
    await expect(row.getByText("ignored 1 listing at 1p")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("bulk-sell-live-guard.png") });
  });

  test("marks an empty price guard invalid while signed out", async () => {
    const guards = page.getByRole("group", { name: /price guards/i });
    const minUndercutters = guards.getByLabel("Min. undercutters", { exact: true });
    const previousValue = await minUndercutters.inputValue();

    await minUndercutters.fill("");
    await expect(minUndercutters).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("[data-workbench-execute]")).toBeDisabled();

    await minUndercutters.fill(previousValue);
  });
});

test.describe("Bulk sell with a signed-in seller", () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("skips an unchanged listing, counts a price update and blocks an empty selection", async () => {
    const fixturePath = test.info().outputPath("wfm-orders.json");
    const order = {
      id: "222222222222222222222222",
      orderType: "sell",
      platinum: 59,
      quantity: 1,
      visible: true,
      modRank: null,
      itemId: "111111111111111111111111",
      itemName: "Bronco Prime Receiver",
      itemUrlName: "bronco_prime_receiver",
      itemThumb: null,
    };
    fs.writeFileSync(fixturePath, JSON.stringify({ sell: [order], buy: [] }));
    harness = await launchPriceGuards({ WFHELPER_WFM_FIXTURES: fixturePath });
    const { page } = harness;
    await openPricedQueue(page);
    const row = page.locator("[data-workbench-row]");
    const footer = page.locator("[data-workbench-footer]");
    const execute = footer.locator("[data-workbench-execute]");
    const reason = footer.locator('[data-workbench-blocked-reason="nothing-to-list"]');

    async function capture(state: string) {
      await row.scrollIntoViewIfNeeded();
      await page.screenshot({
        fullPage: true,
        path: test.info().outputPath(`bulk-sell-${state}.png`),
      });
      await footer.screenshot({ path: test.info().outputPath(`bulk-sell-${state}-footer.png`) });
    }

    await row.locator("[data-workbench-confirm-sales]").check();
    await expect(row.locator("[data-workbench-row-unchanged]")).toHaveText("Listed, no change");
    await expect(execute).toBeDisabled();
    await expect(reason).toContainText("already listed at this price");
    await expect(footer.locator("[data-workbench-totals]")).toHaveCount(0);
    await expect(page.locator("[data-workbench-preview-btn]")).toHaveCount(0);
    await capture("unchanged");

    const price = row.locator("[data-workbench-price]");
    await price.fill("61");
    await price.blur();
    await expect(row.locator("[data-workbench-row-change]")).toHaveText("listed 59p → 61p");
    await expect(footer.locator("[data-workbench-totals]")).toHaveText(
      "1 update · 1 item · 61p total",
    );
    await expect(execute).toHaveText("List 1");
    await expect(execute).toBeEnabled();
    await capture("update");

    await page.locator("[data-workbench-select-none]").click();
    await expect(reason).toHaveText("Tick the items you want to list");
    await expect(execute).toBeDisabled();
    await expect(footer.locator("[data-workbench-totals]")).toHaveCount(0);
    await capture("unticked");
  });
});

test.describe("Bulk sell after signing in", () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("reprices a signed-out suggestion against the seller's existing listing", async () => {
    const fixturePath = test.info().outputPath("wfm-orders.json");
    const order = {
      id: "222222222222222222222222",
      orderType: "sell",
      platinum: 110,
      quantity: 1,
      visible: true,
      modRank: null,
      itemId: "111111111111111111111111",
      itemName: "Bronco Prime Receiver",
      itemUrlName: "bronco_prime_receiver",
      itemThumb: null,
    };
    const orders = { sell: [order], buy: [] };
    fs.writeFileSync(fixturePath, JSON.stringify({ ...orders, session: { loggedIn: false } }));
    harness = await launchPriceGuards({ WFHELPER_WFM_FIXTURES: fixturePath });
    const { page } = harness;
    await openPricedQueue(page);
    const row = page.locator("[data-workbench-row]");
    const footer = page.locator("[data-workbench-footer]");
    const execute = footer.locator("[data-workbench-execute]");
    await expect(footer.locator('[data-workbench-blocked-reason="signed-out"]')).toBeVisible();
    await expect(execute).toBeDisabled();

    const nextMtime = new Date(fs.statSync(fixturePath).mtimeMs + 2_000);
    fs.writeFileSync(fixturePath, JSON.stringify({ ...orders, session: { loggedIn: true } }));
    fs.utimesSync(fixturePath, nextMtime, nextMtime);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    // Four undercutters clear the depth guard. The 15% cap allows a 16p drop from 110p.
    await expect(row.getByText(/^94p \(\d+%\)/)).toBeVisible();
    await expect(row.locator("[data-workbench-row-change]")).toHaveText("listed 110p → 94p");
    await expect(footer.locator("[data-workbench-totals]")).toHaveText(
      "1 update · 1 item · 94p total",
    );
    await expect(execute).toHaveText("List 1");
    await expect(execute).toBeEnabled();
    await page.screenshot({
      fullPage: true,
      path: test.info().outputPath("bulk-sell-signed-in-update.png"),
    });
    await footer.screenshot({
      path: test.info().outputPath("bulk-sell-signed-in-update-footer.png"),
    });

    const guards = page.getByRole("group", { name: /price guards/i });
    const minUndercutters = guards.getByLabel("Min. undercutters", { exact: true });
    const previousValue = await minUndercutters.inputValue();
    await minUndercutters.fill("");
    const reason = footer.locator('[data-workbench-blocked-reason="pricing-inputs"]');
    const hint = reason.locator("[data-workbench-pricing-invalid]");
    await expect(reason).toBeVisible();
    await expect(hint).toHaveText("Fill in every pricing field to update prices");
    await expect(execute).toBeDisabled();
    await expect(minUndercutters).toHaveAttribute("aria-invalid", "true");
    await page.screenshot({
      fullPage: true,
      path: test.info().outputPath("bulk-sell-pricing-invalid.png"),
    });
    await footer.screenshot({
      path: test.info().outputPath("bulk-sell-pricing-invalid-footer.png"),
    });

    await minUndercutters.fill(previousValue);
    await expect(hint).toHaveCount(0);
    await expect(execute).toHaveText("List 1");
    await expect(execute).toBeEnabled();
  });
});

test.describe("Bulk sell with unavailable recent sales", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("keeps the unchecked row in the listing totals", async () => {
    harness = await launchElectronTestHarness("wfh-bulk-sell-unchecked-", {
      entryPoint: path.resolve("e2e/scenarios/bulk-sell-guards.cjs"),
      inventory: inventory(),
      onPage: async (page) => {
        await page.addInitScript(() => {
          window.fetch = async () =>
            Response.json({ error: "Fixture price unavailable" }, { status: 503 });
        });
      },
    });
    const { page } = harness;
    const row = await openQueue(page);

    await expect(
      row.getByText("48h sales unavailable, floor not checked", { exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(row.getByText("far below recent sales")).toHaveCount(0);
    const footer = page.locator("[data-workbench-footer]");
    await expect(
      footer.getByText("1 item not checked against recent sales", { exact: true }),
    ).toBeVisible();
    await expect(footer.locator("[data-workbench-held]")).toHaveCount(0);
    await expect(footer.locator("[data-workbench-totals]")).toHaveText(
      "1 new · 1 item · 59p total",
    );
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-unchecked-row.png") });
  });
});
