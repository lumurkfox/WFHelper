import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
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
  return launchElectronTestHarness("wfh-bulk-sell-review-", {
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
  const label = row
    .locator("label")
    .filter({ has: page.locator("[data-workbench-confirm-sales]") });
  await expect(label).toHaveText("List anyway");
  await expect(label).toHaveAttribute(
    "title",
    "The price is below 60% of the 48h average sale (150p)",
  );
  return row;
}

async function capture(page: Page, state: string) {
  await page.screenshot({
    fullPage: true,
    path: test.info().outputPath(`bulk-sell-${state}.png`),
  });
  await page.locator("[data-workbench-footer]").screenshot({
    path: test.info().outputPath(`bulk-sell-${state}-footer.png`),
  });
}

test.describe("Bulk sell review", () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;

  test.afterEach(async () => {
    await closeElectronTestHarness(harness);
    harness = undefined;
  });

  async function openSignedInQueue(sell: unknown[], workbenchDelayMs = 0) {
    const fixturePath = test.info().outputPath("wfm-orders.json");
    fs.writeFileSync(
      fixturePath,
      JSON.stringify({ sell, buy: [], session: { loggedIn: true }, workbenchDelayMs }),
    );
    harness = await launchPriceGuards({ WFHELPER_WFM_FIXTURES: fixturePath });
    const { page } = harness;
    const row = await openPricedQueue(page);
    await row.locator("[data-workbench-confirm-sales]").check();
    return { page, row, footer: page.locator("[data-workbench-footer]") };
  }

  test("reviews, goes back, then lists and shows the result", async () => {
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
    const { page, row, footer } = await openSignedInQueue([order], 1500);
    await setLayoutViewport(page, 1440, 1350);
    const price = row.locator("[data-workbench-price]");
    await price.fill("61");
    await price.blur();

    const execute = footer.locator("[data-workbench-execute]");
    const summary = footer.locator("[data-workbench-confirm-summary]");
    const send = footer.locator("[data-workbench-confirm-send]");
    const strip = footer.locator("[data-workbench-run-strip]");
    const body = page.locator("[data-workbench-body]");
    const toggle = page.locator("[data-workbench-protection-toggle]");
    const opener = row.locator("[data-workbench-row-protection]");
    await toggle.click();
    await opener.click();
    const protectionControls = [
      toggle,
      page.locator("[data-workbench-protection-drawer] [data-workbench-spare-default]"),
      page.locator("[data-workbench-protection-drawer] [data-workbench-safety-reset]"),
      opener,
      page.locator("[data-workbench-lock]"),
      page.locator("[data-workbench-spare]"),
    ];
    await expect(execute).toHaveText("List 1");
    await execute.click();
    await expect(summary).toBeVisible();
    await expect(body).toHaveAttribute("inert", "");
    await expect(body).toHaveCSS("opacity", "0.45");
    for (const control of protectionControls) await expect(control).toBeDisabled();
    await expect(summary).toHaveText("1 update · 1 item · 61p total");
    const line = footer.locator("[data-workbench-confirm-line]");
    await expect(line).toHaveCount(1);
    await expect(line).toHaveAttribute("data-workbench-confirm-mode", "update");
    await expect(line).toContainText("59p → 61p");
    await expect(footer.locator("[data-workbench-confirm-back]")).toBeFocused();
    await expect(send).toHaveText("List 1 order");
    await capture(page, "protection-review");

    await page.keyboard.press("Enter");
    await expect(summary).toBeHidden();
    await expect(body).not.toHaveAttribute("inert", "");
    await expect(body).toHaveCSS("opacity", "1");
    for (const control of protectionControls) await expect(control).toBeEnabled();
    await opener.click();
    await toggle.click();
    await expect(execute).toBeEnabled();
    await expect(strip).toHaveCount(0);

    await execute.click();
    await expect(summary).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-review-open.png") });
    await capture(page, "review");
    await page.keyboard.press("Escape");
    await expect(summary).toBeHidden();
    await expect(page.locator("[data-bulk-sell-modal]")).toBeVisible();

    await execute.click();
    await send.click();
    await expect(strip).toBeVisible();
    await expect(strip.locator("[data-workbench-cancel]")).toBeVisible();
    await capture(page, "run-strip");

    const results = footer.locator("[data-workbench-run-results]");
    await expect(results.getByRole("status")).toHaveText("1 placed");
    await expect(row.locator("[data-workbench-select]")).not.toBeChecked();
    const status = row.locator("[data-workbench-row-status]");
    await expect(status).toHaveText("Placed");
    await expect(strip).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("bulk-sell-results-placed.png") });
    await capture(page, "run-results");

    await results.locator("[data-workbench-run-dismiss]").click();
    await expect(results).toBeHidden();
    await expect(status).toHaveText("Not ticked");
  });

  test("a failed order stays ticked and says what to do", async () => {
    const { page, row, footer } = await openSignedInQueue([]);
    await footer.locator("[data-workbench-execute]").click();
    await expect(footer.locator("[data-workbench-confirm-line]")).toHaveAttribute(
      "data-workbench-confirm-mode",
      "create",
    );
    await footer.locator("[data-workbench-confirm-send]").click();

    const results = footer.locator("[data-workbench-run-results]");
    await expect(results.getByRole("status")).toHaveText("0 placed · 1 failed");
    await expect(
      results.getByText(
        "Items that didn't go through stay ticked. Check the reason, then list them again.",
        { exact: true },
      ),
    ).toBeVisible();
    const failure = results.locator("[data-workbench-run-failure]");
    await expect(failure).toHaveCount(1);
    const message = "Bronco Prime Receiver isn't on warframe.market, so it can't be listed here.";
    await expect(failure).toHaveText(message);
    await expect(row.locator('[data-workbench-row-status="failed"]')).toHaveText("Failed");
    await expect(row).toContainText(message);
    await expect(row.getByText(message, { exact: true })).toHaveAttribute("title", message);
    await expect(row.getByText(message, { exact: true })).toHaveCSS("-webkit-line-clamp", "2");
    await expect(row.locator("[data-workbench-select]")).toBeChecked();
    await expect(row.locator("[data-workbench-price]")).toHaveAttribute("placeholder", "59");
    await expect(footer.locator("[data-workbench-totals]")).toHaveText(
      "1 new · 1 item · 59p total",
    );
    await page.screenshot({ path: test.info().outputPath("bulk-sell-results-failed.png") });
    await capture(page, "run-failed");

    await results.locator("[data-workbench-run-dismiss]").click();
    await expect(results).toBeHidden();
    await expect(row.locator("[data-workbench-row-status]")).toHaveText("New at 59p");
  });
});
