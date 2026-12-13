import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  restartElectronTestHarness,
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

  await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "59", {
    timeout: 30_000,
  });
  await expect(row.getByRole("cell", { name: "150p", exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

async function openGuards(page: Page) {
  const advanced = page.locator("[data-workbench-pricing-advanced]");
  if ((await advanced.getAttribute("aria-expanded")) === "false") await advanced.click();
  const guards = page.getByRole("group", { name: /price guards/i });
  await expect(guards).toBeVisible();
  return guards;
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
    await expect(row.locator('[data-workbench-row-status="held"]')).toHaveText("Held");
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

  test("folds price guards by default and reprices on reset without changing strategy", async () => {
    const bar = page.locator("[data-workbench-strategy]");
    const strategy = bar.getByRole("combobox");
    const advanced = bar.locator("[data-workbench-pricing-advanced]");
    const status = bar.locator("[data-workbench-guards-status]");
    const reset = bar.locator("[data-workbench-guards-reset]");
    const row = page.locator("[data-workbench-row]");
    const held = page.locator("[data-workbench-held]");

    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await expect(bar.locator("fieldset")).toBeHidden();
    await expect(status).toHaveText("Guards: default");
    await expect(reset).toHaveCount(0);
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-bar.png") });

    const guards = await openGuards(page);
    await expect(advanced).toHaveAttribute("aria-expanded", "true");
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-advanced.png") });
    await page.screenshot({ path: test.info().outputPath("bulk-sell-advanced-window.png") });
    await strategy.selectOption("match-cheapest");
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "60");
    await expect(held).toBeVisible();
    await expect(status).toHaveText("Guards: default");

    const depth = guards.getByLabel("Cheaper listings needed");
    const dropPercent = guards.getByLabel("Biggest price drop (%)");
    const dropPlat = guards.getByLabel("Biggest price drop (p)");
    const outlier = guards.getByLabel("Skip unusually low prices (%)");
    const floor = guards.getByLabel("Hold if below 48h sales (%)");
    await depth.fill("2");
    await dropPercent.fill("10");
    await dropPlat.fill("20");
    await outlier.fill("0");
    await floor.fill("0");
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "1");
    await expect(held).toHaveCount(0);
    await advanced.click();
    await expect(guards).toBeHidden();
    await expect(status).toHaveText("Guards: changed");
    await expect(reset).toHaveText("Reset guards");
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-guards-changed.png") });

    await reset.click();
    await expect(status).toHaveText("Guards: default");
    await expect(reset).toHaveCount(0);
    await expect(strategy).toHaveValue("match-cheapest");
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "60");
    await expect(held).toBeVisible();
    await openGuards(page);
    await expect(depth).toHaveValue("3");
    await expect(dropPercent).toHaveValue("15");
    await expect(dropPlat).toHaveValue("30");
    await expect(outlier).toHaveValue("40");
    await expect(floor).toHaveValue("60");
    await advanced.click();
    await strategy.selectOption("cheapest-minus-one");
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "59");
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
    const guards = await openGuards(page);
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
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "1");
    await expect(row.getByText("ignored 1 listing at 1p")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("bulk-sell-live-guard.png") });
    await page.locator("[data-workbench-guards-reset]").click();
    await expect(held).toBeVisible();
  });

  test("marks an empty price guard invalid while signed out", async () => {
    const bar = page.locator("[data-workbench-strategy]");
    const advanced = bar.locator("[data-workbench-pricing-advanced]");
    const guards = await openGuards(page);
    const execute = page.locator("[data-workbench-execute]");
    for (const [label, invalidValue] of [
      ["Cheaper listings needed", ""],
      ["Hold if below 48h sales (%)", "120"],
    ]) {
      const input = guards.getByLabel(label);
      const previousValue = await input.inputValue();
      await input.fill(invalidValue);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(execute).toBeDisabled();

      await input.fill(previousValue);
      await expect(input).toHaveAttribute("aria-invalid", "false");
    }

    const dropPercent = bar.getByLabel("Biggest price drop (%)");
    const previousValue = await dropPercent.inputValue();
    await dropPercent.fill("0");
    await expect(dropPercent).toHaveAttribute("aria-invalid", "true");
    await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "true");
    await expect(guards).toBeVisible();
    await expect(dropPercent).toBeVisible();
    await expect(dropPercent).toHaveAttribute("aria-invalid", "true");
    await expect(bar.locator("[data-workbench-guards-status]")).toHaveText("Guards: fix values");
    await expect(execute).toBeDisabled();

    await dropPercent.fill(previousValue);
    await expect(dropPercent).toHaveAttribute("aria-invalid", "false");
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await expect(guards).toBeHidden();
  });

  test("remembers strategy, offset and guard after reopening Bulk Sell and restarting Electron", async () => {
    if (!harness) throw new Error("Electron harness is missing");
    const dialog = page.getByRole("dialog", { name: "Bulk Sell" });
    const bar = dialog.locator("[data-workbench-strategy]");
    const strategy = bar.getByRole("combobox");
    const advanced = bar.locator("[data-workbench-pricing-advanced]");
    if ((await advanced.getAttribute("aria-expanded")) === "true") await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "false");

    await strategy.selectOption("percent-offset");
    const percentOffset = bar.getByLabel("Offset %");
    await expect(percentOffset).toBeVisible();
    const previousPercentOffset = await percentOffset.inputValue();
    await percentOffset.fill("-5");
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-percent.png") });
    await percentOffset.fill(previousPercentOffset);

    await strategy.selectOption("bounded-cheapest-average");
    await expect(bar.getByLabel("Listings", { exact: true })).toBeVisible();
    await expect(bar.getByLabel("Within (%) of cheapest")).toBeVisible();
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-bounded.png") });

    await strategy.selectOption("target-margin");
    const cost = bar.getByLabel("Your cost (p)");
    const prompt = bar.getByText("Enter your cost to price items");
    const row = dialog.locator("[data-workbench-row]");
    await expect(cost).toHaveValue("0");
    await expect(cost).toHaveAttribute("aria-invalid", "true");
    await expect(prompt).toBeVisible();
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "");
    await expect(row.locator('[data-workbench-row-status="no-price"]')).toHaveText("No price");
    await expect(bar.getByLabel("Margin %")).toBeVisible();
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-margin.png") });
    await page.screenshot({ path: test.info().outputPath("bulk-sell-cost-needed.png") });
    await cost.fill("40");
    await expect(prompt).toBeHidden();
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "48");
    await expect(row.locator('[data-workbench-row-status="held"]')).toHaveText("Held");
    await cost.clear();
    await expect(prompt).toBeVisible();
    await expect(row.locator('[data-workbench-row-status="stale"]')).toHaveText("Not updated");

    await strategy.selectOption("median-90d");
    const medianOffset = bar.locator("[data-workbench-median-offset]");
    await expect(medianOffset).toBeVisible();
    await medianOffset.fill("-3");
    await bar.screenshot({ path: test.info().outputPath("bulk-sell-pricing-median.png") });

    await dialog.locator("[data-workbench-strategy] select").selectOption({
      label: "48h average sale",
    });
    await dialog.locator("[data-workbench-median-offset]").fill("7");
    const guards = await openGuards(page);
    await guards.getByLabel("Hold if below 48h sales (%)").fill("75");
    await expect(dialog.locator("[data-workbench-guards-status]")).toHaveText("Guards: changed");

    async function expectSavedPricing(page: Page) {
      const bar = page.locator("[data-workbench-strategy]");
      await expect(bar.getByRole("combobox")).toHaveValue("median-48h");
      await expect(bar.locator("[data-workbench-median-offset]")).toHaveValue("7");
      await expect(bar.locator("[data-workbench-guards-status]")).toHaveText("Guards: changed");
      const savedGuards = await openGuards(page);
      await expect(savedGuards.getByLabel("Hold if below 48h sales (%)")).toHaveValue("75");
    }

    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.locator("[data-bulk-sell-open]").click();
    await expectSavedPricing(page);

    harness = await restartElectronTestHarness(harness);
    page = harness.page;
    await openQueue(page);
    await expectSavedPricing(page);

    await page.locator("[data-workbench-guards-reset]").click();
    await page.locator("[data-workbench-median-offset]").fill("0");
    await page.locator("[data-workbench-strategy] select").selectOption("cheapest-minus-one");
    await expect(page.locator("[data-workbench-guards-status]")).toHaveText("Guards: default");
    await expect(page.locator("[data-workbench-held]")).toBeVisible({ timeout: 30_000 });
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
    await expect(row.locator("[data-workbench-row-change]")).toHaveText("Update 59p → 61p");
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
    const price = row.locator("[data-workbench-price]");
    await expect(price).toHaveAttribute("placeholder", "94");
    await expect(row.locator("[data-workbench-row-change]")).toHaveText("Update 110p → 94p");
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

    const guards = await openGuards(page);
    const dropPercent = guards.getByLabel("Biggest price drop (%)");
    const previousValue = await dropPercent.inputValue();
    const damping = row.getByText("capped at max drop", { exact: true });
    const ignored = row.getByText("ignored 1 listing at 1p", { exact: true });
    await expect(damping).toBeVisible();
    await expect(ignored).toBeVisible();
    await dropPercent.fill("0");
    const staleTitle = "Not updated: fix the pricing fields above";
    await expect(price).toHaveAttribute("placeholder", "94");
    await expect(price).toHaveAttribute("title", staleTitle);
    await expect(price).toHaveClass(/placeholder:line-through/);
    const status = row.locator("[data-workbench-row-status]");
    await expect(status).toHaveText("Not updated");
    await expect(status).toHaveAttribute("title", staleTitle);
    await expect(damping).toHaveCount(0);
    await expect(ignored).toHaveCount(0);
    const reason = footer.locator('[data-workbench-blocked-reason="pricing-inputs"]');
    const hint = reason.locator("[data-workbench-pricing-invalid]");
    await expect(reason).toBeVisible();
    await expect(hint).toHaveText("Fix the highlighted pricing fields to update prices");
    await expect(execute).toBeDisabled();
    await expect(dropPercent).toHaveAttribute("aria-invalid", "true");
    await page.screenshot({ path: test.info().outputPath("bulk-sell-prices-stale.png") });
    await page.screenshot({
      fullPage: true,
      path: test.info().outputPath("bulk-sell-pricing-invalid.png"),
    });
    await footer.screenshot({
      path: test.info().outputPath("bulk-sell-pricing-invalid-footer.png"),
    });

    await dropPercent.fill(previousValue);
    await expect(hint).toHaveCount(0);
    await expect(price).not.toHaveAttribute("title", staleTitle);
    await expect(price).not.toHaveClass(/placeholder:line-through/);
    await expect(status).toHaveText("Update 110p → 94p");
    await expect(damping).toBeVisible();
    await expect(ignored).toBeVisible();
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
    await expect(row.locator('[data-workbench-row-status="held"]')).toHaveCount(0);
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
