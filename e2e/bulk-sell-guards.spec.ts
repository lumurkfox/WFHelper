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

test.describe("Bulk sell price guards", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;
  let page: Page;

  test.beforeAll(async () => {
    const pricePath = "/v1/prices/bronco_prime_receiver";
    let price: string;
    harness = await launchElectronTestHarness("wfh-bulk-sell-guards-", {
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
    const row = page.locator("[data-workbench-row]");
    await expect(row).toBeVisible({ timeout: 30_000 });
    await page.locator("[data-workbench-select-all]").click();
    await page.locator("[data-workbench-load-market]").click();
    await expect(row.getByText(/^59p \(\d+%\)/)).toBeVisible({ timeout: 30_000 });
    await expect(row.getByText("48h avg sale 150p", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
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
    await expect(footer.getByText("0 listings, 0 items, 0p total", { exact: true })).toBeVisible();
    await expectSignInRequired();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-held-row.png") });
  });

  test("confirming the price adds the held row to totals", async () => {
    await expect(page.locator("[data-workbench-held]")).toBeVisible();
    await page.locator("[data-workbench-confirm-sales]").check();
    const footer = page.locator("[data-workbench-footer]");
    await expect(footer.locator("[data-workbench-held]")).toHaveCount(0);
    await expect(footer.getByText("1 listings, 1 items, 59p total", { exact: true })).toBeVisible();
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
    await expect(page.locator("[data-workbench-footer]")).toContainText(
      "1 listings, 1 items, 59p total",
    );
    await outlier.fill("0");
    await page.locator("[data-workbench-apply-strategy]").click();
    const row = page.locator("[data-workbench-row]");
    await expect(row.getByText(/^1p \(\d+%\)/)).toBeVisible();
    await expect(row.getByText("ignored 1 listing at 1p")).toHaveCount(0);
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
    await page.locator("[data-workbench-select-all]").click();
    await page.locator("[data-workbench-load-market]").click();

    await expect(
      row.getByText("48h sales unavailable, floor not checked", { exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(row.getByText("far below recent sales")).toHaveCount(0);
    const footer = page.locator("[data-workbench-footer]");
    await expect(
      footer.getByText("1 rows not checked against recent sales", { exact: true }),
    ).toBeVisible();
    await expect(footer.locator("[data-workbench-held]")).toHaveCount(0);
    await expect(footer.getByText("1 listings, 1 items, 59p total", { exact: true })).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("bulk-sell-unchecked-row.png") });
  });
});
