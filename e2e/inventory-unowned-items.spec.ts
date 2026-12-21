import { test, expect } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";

const ASH = "/Lotus/Powersuits/Ninja/Ninja";
const ASH_PRIME = "/Lotus/Powersuits/Ninja/AshPrime#missing";
const inventory = { Suits: [{ ItemType: ASH, XP: 0 }] };

type Page = ElectronTestHarness["page"];

async function showEquipment(page: Page): Promise<void> {
  await openView(page, "inventory");
  await page.locator('[data-tour-tab="equipment"]').click();
  // Keep both variants on the first page when the whole catalog is visible.
  await page.locator(".view-sticky-filters .shared-filter-search input").fill("Ash");
  await expect(page.locator(`[data-inventory-card="${ASH}"]`)).toBeVisible({ timeout: 15_000 });
}

async function openOwnedFilter(page: Page) {
  await page.locator("[data-advanced-filters-toggle]").click();
  const panel = page.locator(".inventory-filter-popover");
  await expect(panel).toBeVisible();
  return panel
    .locator(".shared-chip-group")
    .filter({ has: page.getByText("Owned", { exact: true }) });
}

test.describe("Inventory unowned items", () => {
  test.setTimeout(180_000);

  test("Equipment hides missing cards and the Owned filter by default", async () => {
    const harness = await launchElectronTestHarness("wfh-owned-default-", { inventory });
    try {
      const { page } = harness;
      await showEquipment(page);
      await expect(page.locator("[data-card-missing]")).toHaveCount(0);
      await expect(await openOwnedFilter(page)).toHaveCount(0);
    } finally {
      await closeElectronTestHarness(harness);
    }
  });

  test.describe("with unowned items enabled", () => {
    test.describe.configure({ mode: "serial" });
    let harness: ElectronTestHarness | undefined;

    test.beforeAll(async () => {
      harness = await launchElectronTestHarness("wfh-unowned-", {
        inventory,
        storage: { wf_show_unowned_inventory: "1" },
      });
    });

    test.afterAll(async () => {
      await closeElectronTestHarness(harness);
    });

    test("Equipment, Arcanes and Everything show missing cards", async () => {
      const { page } = harness!;
      await showEquipment(page);
      const prime = page.locator(`[data-inventory-card="${ASH_PRIME}"]`);
      await expect(prime.locator("[data-card-missing]")).toHaveText("Not owned", {
        timeout: 15_000,
      });
      // Only the picture fades; the badges and the label keep their colours.
      await expect(prime.locator(".item-img-wrap > :first-child")).toHaveClass(/\bgrayscale\b/);
      await expect(prime.locator(".item-img-wrap")).not.toHaveClass(/\b(grayscale|opacity-40)\b/);
      await expect(prime.locator("[data-card-missing]")).toHaveCSS("opacity", "1");
      await expect(prime.locator(".item-img-wrap")).not.toContainText(/x\d+/);
      await expect(page.locator(`[data-inventory-card="${ASH}"]`)).toContainText("x1");
      await prime.screenshot({
        path: test.info().outputPath("unowned-card.png"),
        animations: "disabled",
      });

      await test.step("Open and close unowned Ash Prime details", async () => {
        await prime.click();
        const dialog = page.getByRole("dialog", { name: "Ash Prime", exact: true });
        const detail = dialog.locator("[data-item-detail]");
        await expect(detail).toBeVisible();
        await expect(dialog.getByRole("heading", { name: "Ash Prime", exact: true })).toBeVisible();
        await detail.locator(".detail-close").click();
        await expect(dialog).toBeHidden();
      });

      const search = page.locator(".view-sticky-filters .shared-filter-search input");
      await page.locator('[data-tour-tab="arcanes"]').click();
      await search.fill("Bellicose");
      const arcane = page.locator("[data-inventory-card]").filter({ hasText: "Arcane Bellicose" });
      await expect(arcane.locator("[data-card-missing]")).toHaveText("Not owned");

      await search.fill("Ash");
      await page.locator('[data-tour-tab="everything"]').click();
      await expect(page.locator(`[data-inventory-card="${ASH}"]`)).toBeVisible();
      await expect(
        page.locator(`[data-inventory-card="${ASH_PRIME}"] [data-card-missing]`),
      ).toHaveText("Not owned");
    });

    test("Owned switches between owned and missing equipment", async () => {
      const { page } = harness!;
      await showEquipment(page);
      const missing = page.locator("[data-card-missing]");
      await expect(missing.first()).toBeVisible({ timeout: 15_000 });
      const owned = await openOwnedFilter(page);
      await owned.getByRole("button", { name: "Yes", exact: true }).click();
      await expect(missing).toHaveCount(0);
      await expect(page.locator(`[data-inventory-card="${ASH}"]`)).toBeVisible();

      await owned.getByRole("button", { name: "No", exact: true }).click();
      await expect(missing.first()).toBeVisible();
      await expect(
        page.locator("[data-inventory-card]:not(:has([data-card-missing]))"),
      ).toHaveCount(0);
    });

    test("missing equipment cannot be selected in the table", async () => {
      const { page } = harness!;
      await openView(page, "settings");
      await page.locator('[data-tour-tab="appearance"]').click();
      await page.locator('[data-appearance-tab="theme"]').click();
      await page.locator('[data-inventory-view-mode] [data-segment-value="list"]').click();
      await openView(page, "inventory");
      await page.locator('[data-tour-tab="equipment"]').click();
      await page.locator("[data-inventory-select-toggle]").click();
      const row = page
        .locator("[data-list-row]")
        .filter({ has: page.locator("[data-owned-zero]") })
        .first();
      await expect(row.locator("[data-owned-zero]")).toHaveText("Not owned", { timeout: 15_000 });
      await expect(row.locator("[data-inventory-select-item]")).toBeDisabled();
    });
  });
});
