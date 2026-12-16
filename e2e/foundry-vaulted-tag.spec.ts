import { test, expect } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  type ElectronTestHarness,
} from "./electronTestHarness";

// Frost Prime drops from no relic, so it is vaulted; the Burston is not a Prime item.
const FROST_PRIME_BP = "/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint";
const BURSTON_BP = "/Lotus/Types/Recipes/Weapons/BurstonRifleBlueprint";

function inventory() {
  return {
    Suits: [],
    Recipes: [
      { ItemType: FROST_PRIME_BP, ItemCount: 1 },
      { ItemType: BURSTON_BP, ItemCount: 1 },
    ],
    MiscItems: [],
  };
}

test.describe("Foundry vaulted tag", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-foundry-vaulted-", { inventory: inventory() });
    await harness.page.locator('#sidebar [data-view="foundry"]').click();
    await expect(harness.page.locator(".resource-card").first()).toBeVisible({ timeout: 90_000 });
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("a vaulted blueprint's tile carries the tag, an unvaulted one does not", async () => {
    const page = harness!.page;
    const frost = page.locator(".resource-card", { hasText: "Frost Prime" });
    const burston = page.locator(".resource-card", { hasText: "Burston" });

    await expect(frost.locator("[data-foundry-vaulted]")).toBeVisible({ timeout: 30_000 });
    await expect(burston).toBeVisible();
    await expect(burston.locator("[data-foundry-vaulted]")).toHaveCount(0);
  });

  test("the Vaulted badges setting hides the tag", async () => {
    const page = harness!.page;
    await page.evaluate(() => localStorage.setItem("wf_show_vaulted_badges", "0"));
    await page.reload();
    await page.locator('#sidebar [data-view="foundry"]').click();
    const frost = page.locator(".resource-card", { hasText: "Frost Prime" });
    await expect(frost).toBeVisible({ timeout: 90_000 });
    await expect(frost.locator("[data-foundry-vaulted]")).toHaveCount(0);
  });
});
