import fs from "node:fs";
import path from "node:path";

import { test, expect as baseExpect, type Page } from "@playwright/test";

import { DB_GET_MASTERY } from "../config/shared/ipcChannels";
import { WFM_PRICE_BASIS } from "../config/shared/wfmStats";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { stubWfmPublicGet } from "./wfmPublicStub";

// Runtime coverage for e2e-affected: WorkbenchQueueFilters, WorkbenchQueueTable, WorkbenchQueueRow, WorkbenchProtection.
const expect = baseExpect.configure({ timeout: 30_000 });
const PARTS = "/Lotus/Types/Recipes/Weapons/WeaponParts/";
const smallQueue = ["AcceltraPrimeBarrel", "AcceltraPrimeReceiver", "AcceltraPrimeStock"];

function largeQueue() {
  const resources = JSON.parse(
    fs.readFileSync("node_modules/warframe-public-export-plus/ExportResources.json", "utf8"),
  ) as Record<string, { primeSellingPrice?: number }>;
  return Object.keys(resources)
    .filter((ref) => ref.startsWith(PARTS) && resources[ref].primeSellingPrice)
    .map((ref) => ref.slice(PARTS.length))
    .filter((part) => /^[A-Z][a-z]+Prime(Barrel|Receiver|Stock|Blade|Handle|Link)$/.test(part))
    .slice(0, 120);
}

async function launchTable(parts: string[], includeSet = false) {
  const catalog = parts.map((part, index) => {
    const name = part.replace("Prime", " Prime ");
    return {
      id: (index + 1).toString(16).padStart(24, "0"),
      gameRef: PARTS + part,
      slug: name.toLowerCase().replaceAll(" ", "_"),
      i18n: { en: { name } },
    };
  });
  const miscItems = catalog.map(({ gameRef }) => ({ ItemType: gameRef, ItemCount: 5 }));
  if (includeSet) {
    catalog.push({
      id: "111111111111111111111111",
      gameRef: "/Lotus/Weapons/Tenno/LongGuns/PrimeAcceltra/PrimeAcceltraWeapon#set",
      slug: "acceltra_prime_set",
      i18n: { en: { name: "Acceltra Prime Set" } },
    });
  }
  const catalogPath = test.info().outputPath("catalog.json");
  fs.writeFileSync(catalogPath, JSON.stringify(catalog));

  // Undercut by 1p. Only 59p falls below 60% of the 150p sales average.
  const orders = Object.fromEntries(
    catalog.map(({ slug }, index) => {
      const lowest = [100, 60, 130][index % 3];
      return [
        slug,
        [0, 2, 5, 10].map((offset) => ({
          type: "sell",
          platinum: lowest + offset,
          quantity: 1,
          visible: true,
          user: { ingameName: `Seller${offset}`, status: "ingame" },
        })),
      ];
    }),
  );
  const harness = await launchElectronTestHarness("wfh-bulk-sell-table-", {
    entryPoint: path.resolve("e2e/scenarios/bulk-sell-catalog.cjs"),
    env: { WFHELPER_BULK_SELL_CATALOG: catalogPath },
    inventory: {
      Suits: [],
      MiscItems: miscItems,
      Recipes: includeSet
        ? [{ ItemType: "/Lotus/Types/Recipes/Weapons/AcceltraPrimeBlueprint", ItemCount: 5 }]
        : [],
    },
    onPage: async (page) => {
      await page.addInitScript((priceBasis) => {
        window.fetch = async (input) => {
          const url = new URL(input instanceof Request ? input.url : input, location.href);
          const slug = /^\/v1\/prices\/([^/]+)$/.exec(url.pathname)?.[1];
          return slug
            ? Response.json({ ok: true, data: { slug, median: 150, priceBasis } })
            : Response.json({ error: "Fixture unavailable" }, { status: 503 });
        };
      }, WFM_PRICE_BASIS);
    },
  });
  try {
    await stubWfmPublicGet(harness.app, { orders });
    return harness;
  } catch (error) {
    await closeElectronTestHarness(harness);
    throw error;
  }
}

async function openQueue(page: Page, count: number, tab = "all_parts") {
  await openView(page, "inventory");
  await page.locator(`[data-tour-tab="${tab}"]`).click();
  await expect(page.locator("[data-inventory-card]").first()).toBeVisible();
  await page.locator("[data-inventory-select-toggle]").click();
  const selectAll = page.locator("[data-inventory-select-all]");
  await expect(selectAll).toHaveText(`Select all ${count} filtered`);
  await selectAll.click();
  await page.locator("[data-bulk-sell-open]").click();
  await expect(page.locator("[data-workbench-price-progress]")).toHaveAttribute(
    "data-workbench-price-progress",
    `${count}/${count}`,
    { timeout: 120_000 },
  );
  await expect(page.locator("[data-workbench-price-stop]")).toHaveCount(0);
}

function rowIds(page: Page) {
  return page
    .locator("[data-workbench-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-workbench-row")));
}

async function capture(page: Page, state: string, group = "table") {
  await page.screenshot({
    animations: "disabled",
    fullPage: true,
    path: test.info().outputPath(`bulk-sell-${group}-${state}.png`),
  });
}

test.describe("Bulk sell table", () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;

  test.afterEach(async () => {
    await closeElectronTestHarness(harness);
    harness = undefined;
  });

  async function openPricedQueue() {
    harness = await launchTable(smallQueue);
    const { page } = harness;
    await openQueue(page, 3);
    await expect(page.locator('[data-workbench-row-status="held"]')).toHaveText("Held");
    await expect(page.locator('[data-workbench-row-status="new"]')).toHaveCount(2);
    return page;
  }

  test("edits protection from the drawer and row, then cancels and confirms reset", async () => {
    const page = await openPricedQueue();
    await setLayoutViewport(page, 1440, 1200);
    const rows = page.locator("[data-workbench-row]").filter({
      has: page.locator("[data-workbench-row-protection]"),
    });
    const safe = rows.locator("[data-workbench-row-safe]");
    const drawer = page.locator("[data-workbench-protection-drawer]");
    const toggle = page.locator("[data-workbench-protection-toggle]");
    const expander = page.locator("[data-workbench-row-expander]");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("columnheader", { name: "Protection" })).toHaveCount(0);
    await expect(
      page
        .locator("[data-workbench-lock], [data-workbench-spare], [data-workbench-set-keep]")
        .or(page.getByRole("button", { name: /^(Lock|Keep set)$/ }))
        .or(page.getByLabel("Spares", { exact: true })),
    ).toHaveCount(0);
    // The unmastered recipe reserves one of each part even with zero default spares.
    await expect(safe).toHaveText(["5 / 4", "5 / 4", "5 / 4"]);
    for (const row of await rows.all()) {
      await expect(row.locator("[data-workbench-row-protection]")).toBeVisible();
      await expect(row.locator("[data-workbench-qty]")).toHaveValue("4");
    }
    await capture(page, "default", "protection");

    await toggle.click();
    const defaults = drawer.locator("[data-workbench-spare-default]");
    const reset = drawer.locator("[data-workbench-safety-reset]");
    await expect(defaults).toBeVisible();
    await expect(defaults).toHaveAccessibleName("Default spares");
    const legend = drawer.locator("[data-workbench-legend]");
    await expect(legend.getByText("Protection reasons")).toBeVisible();
    await expect(legend.getByRole("listitem")).toHaveCount(9);
    await expect(legend.getByText("Keeping spares")).toBeVisible();
    await expect(legend).not.toContainText(/\p{Nd}|\{count\}/u);
    await legend.screenshot({
      animations: "disabled",
      path: test.info().outputPath("bulk-sell-protection-legend.png"),
    });
    await expect(reset).toBeVisible();
    await capture(page, "drawer", "protection");

    await defaults.fill("2");
    await defaults.blur();
    await expect(safe).toHaveText(["5 / 3", "5 / 3", "5 / 3"]);
    for (const row of await rows.all()) {
      await expect(row.locator("[data-workbench-qty]")).toHaveValue("3");
    }
    await toggle.click();

    const row = rows.filter({ hasText: "Acceltra Prime Receiver" });
    const chip = row.locator("[data-workbench-row-protection]");
    const rowSafe = row.locator("[data-workbench-row-safe]");
    const qty = row.locator("[data-workbench-qty]");
    const spare = expander.locator("[data-workbench-spare]");
    const lock = expander.locator("[data-workbench-lock]");
    await chip.click();
    await spare.fill("3");
    await spare.blur();
    await expect(rowSafe).toHaveText("5 / 2");
    await expect(qty).toHaveValue("2");
    await expect(
      rows.filter({ hasNotText: "Receiver" }).locator("[data-workbench-row-safe]"),
    ).toHaveText(["5 / 3", "5 / 3"]);
    await lock.click();
    await expect(rowSafe).toHaveText("5 / 0");
    await expect(row.locator("[data-workbench-confirm-sales]")).toHaveCount(0);
    const reasons = expander.locator("[data-workbench-row-reason]");
    await expect(reasons.first()).toBeVisible();
    await expect(reasons.filter({ hasText: /^Keeping 3 spares$/ })).toBeVisible();
    await expect(reasons.filter({ hasText: /\*|\)\s*\(/ })).toHaveCount(0);
    await expect(qty).toHaveValue("0");
    await expect(chip).toHaveText("Locked");
    await expect(spare).toHaveValue("3");
    await capture(page, "row-expanded", "protection");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "false");
    await expect(row.locator("[data-workbench-row-overrides]")).toHaveText("Keeping 3");
    await chip.click();
    await lock.click();
    await expect(rowSafe).toHaveText("5 / 2");
    await lock.click();
    await expect(rowSafe).toHaveText("5 / 0");

    const { app } = harness!;
    type ResetFixture = { resetMessages?: string[] };
    await evaluateInMain(app, ({ dialog }) => {
      const messages: string[] = [];
      (globalThis as ResetFixture).resetMessages = messages;
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = args.at(-1) as { message: string };
        messages.push(options.message);
        return { response: messages.length === 1 ? 1 : 0 };
      }) as unknown as typeof dialog.showMessageBox;
    });
    const messages = () => evaluateInMain(app, () => (globalThis as ResetFixture).resetMessages);
    const prompt = "Reset all locks, spares and set-keeps?";
    await toggle.click();
    await reset.click();
    await expect.poll(messages).toEqual([prompt]);
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await expect(spare).toHaveValue("3");
    await expect(rowSafe).toHaveText("5 / 0");
    await reset.click();
    await expect.poll(messages).toEqual([prompt, prompt]);
    await expect(lock).toHaveAttribute("aria-pressed", "false");
    await expect(spare).toHaveValue("");
    await expect(defaults).toHaveValue("0");
    await expect(safe).toHaveText(["5 / 4", "5 / 4", "5 / 4"]);
  });

  test("names the missing recipe protection and lets Keep set reserve one full set", async () => {
    harness = await launchTable(smallQueue, true);
    const { app, page } = harness;
    // Without mastery the recipe floor won't mask the one-set reservation.
    await evaluateInMain(
      app,
      ({ ipcMain }, channel) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => null);
      },
      DB_GET_MASTERY,
    );
    await page.reload();
    await openQueue(page, 1, "full_sets");
    const banner = page.locator("[data-workbench-degraded]").filter({
      hasText: "recipes you have not mastered",
    });
    await expect(banner).toBeVisible();
    await expect(banner).not.toContainText(/pinnedGoal|unmasteredRecipe/);
    await expect(page.locator("[data-workbench-queue]")).toBeVisible();
    await capture(page, "degraded", "protection");

    const safe = page.locator("[data-workbench-row-safe]");
    await expect(safe).toHaveText("5 / 5");
    await page.locator("[data-workbench-row-protection]").click();
    const keep = page.locator("[data-workbench-set-keep]");
    await keep.click();
    await expect(safe).toHaveText("5 / 4");
    await expect(page.locator("[data-workbench-qty]")).toHaveValue("4");
    await keep.click();
    await expect(safe).toHaveText("5 / 5");
  });

  test("puts held rows first, sorts by price and keeps the edited row in place", async () => {
    const page = await openPricedQueue();
    // Row ids follow inventory traversal, so identify each once by its suggestion.
    async function idAtPrice(price: number) {
      const row = page.locator("[data-workbench-row]").filter({
        has: page.locator(`[data-workbench-price][placeholder="${price}"]`),
      });
      await expect(row).toHaveCount(1);
      return row.getAttribute("data-workbench-row");
    }
    const low = await idAtPrice(59);
    const middle = await idAtPrice(99);
    const high = await idAtPrice(129);
    await expect(
      page.locator(`[data-workbench-row="${low}"] [data-workbench-row-status]`),
    ).toHaveText("Held");
    await expect.poll(() => rowIds(page)).toEqual([low, high, middle]);
    await capture(page, "default");

    const header = page.getByRole("columnheader", { name: /your price/i });
    const sort = header.getByRole("button");
    const filter = page.locator("[data-workbench-filter]");
    await filter.fill("Stock");
    await expect.poll(() => rowIds(page)).toEqual([high]);
    await sort.click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await filter.fill("");
    await expect.poll(() => rowIds(page)).toEqual([low, middle, high]);
    await sort.click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect.poll(() => rowIds(page)).toEqual([high, middle, low]);
    await capture(page, "sorted");

    const row = page.locator(`[data-workbench-row="${middle}"]`);
    const price = row.locator("[data-workbench-price]");
    const status = row.locator("[data-workbench-row-status]");
    await price.fill("0");
    await price.press("Tab");
    await expect(price).toHaveValue("");
    await expect(status).toHaveText("New at 99p");

    await price.fill("200");
    await price.press("Tab");
    await expect(status).toHaveText("New at 200p");
    await expect.poll(() => rowIds(page)).toEqual([high, middle, low]);

    await price.fill("13");
    await price.press("Tab");
    await expect(status).toHaveText("New at 13p");
    await price.fill("12.6");
    await price.press("Tab");
    await expect(price).toHaveValue("13");
    await expect(status).toHaveText("New at 13p");
  });

  test("keeps a confirmed row visible until Needs attention is turned off", async () => {
    const page = await openPricedQueue();
    const chip = page.locator("[data-workbench-needs-attention]");
    await expect(chip).toHaveAttribute("data-workbench-needs-attention-count", "1");
    await expect(chip).toHaveText("Needs attention (1)");
    const held = page.locator("[data-workbench-row]").filter({
      has: page.locator('[data-workbench-row-status="held"]'),
    });
    const id = await held.getAttribute("data-workbench-row");
    await chip.click();
    await expect.poll(() => rowIds(page)).toEqual([id]);
    await capture(page, "attention");
    await held.locator("[data-workbench-confirm-sales]").check();
    await expect(chip).toHaveAttribute("data-workbench-needs-attention-count", "0");
    await expect(chip).toHaveText("Needs attention (0)");
    await expect.poll(() => rowIds(page)).toEqual([id]);
    await expect(page.locator('[data-workbench-row-status="new"]')).toHaveText("New at 59p");
    await chip.click();
    await expect(page.locator("[data-workbench-row]")).toHaveCount(3);
    await page.locator("[data-workbench-more-filters]").click();
    await expect(page.locator("[data-workbench-select-invert]")).toBeVisible();
    await capture(page, "more-filters");
  });

  test("the header ticks all 120 matches before Show more reveals the last 20", async () => {
    harness = await launchTable(largeQueue());
    const { page } = harness;
    await openQueue(page, 120);
    const rows = page.locator("[data-workbench-row]");
    const more = page.locator("[data-workbench-show-more]");
    const header = page.locator("[data-workbench-select-all-header]");
    await expect(rows).toHaveCount(100);
    await expect(more).toBeVisible();
    await expect(more).toHaveText("Show 20 more");
    await page.screenshot({ path: test.info().outputPath("bulk-sell-queue-120.png") });
    await expect(header).toHaveAttribute("aria-label", "Tick all 120 matching");
    await expect(header).toBeChecked();
    await header.uncheck();
    await expect(page.getByText("120 items to sell, 0 ticked")).toBeVisible();
    await header.check();
    await expect(page.getByText("120 items to sell, 120 ticked")).toBeVisible();
    await more.scrollIntoViewIfNeeded();
    await capture(page, "show-more");
    await more.click();
    await expect(rows).toHaveCount(120);
    await expect(rows.locator("[data-workbench-select]:checked")).toHaveCount(120);
    await expect(more).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("bulk-sell-queue-120-more.png") });
  });
});
