import { test, expect } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  type ElectronTestHarness,
} from "./electronTestHarness";

// None of Saryn Prime's relics drops anywhere, so it is vaulted; the Burston is not a Prime
// item. Frost Prime used to be the vaulted pick until Perita brought four of its relics back.
const SARYN_PRIME_BP = "/Lotus/Types/Recipes/WarframeRecipes/SarynPrimeBlueprint";
const BURSTON_BP = "/Lotus/Types/Recipes/Weapons/BurstonRifleBlueprint";

function inventory() {
  return {
    Suits: [],
    Recipes: [
      { ItemType: SARYN_PRIME_BP, ItemCount: 1 },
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
    const saryn = page.locator(".resource-card", { hasText: "Saryn Prime" });
    const burston = page.locator(".resource-card", { hasText: "Burston" });

    await expect(saryn.locator("[data-foundry-vaulted]")).toBeVisible({ timeout: 30_000 });
    await expect(burston).toBeVisible();
    await expect(burston.locator("[data-foundry-vaulted]")).toHaveCount(0);
  });

  test("the Vaulted badges setting hides the tag", async () => {
    const page = harness!.page;
    await page.evaluate(() => localStorage.setItem("wf_show_vaulted_badges", "0"));
    await page.reload();
    await page.locator('#sidebar [data-view="foundry"]').click();
    const saryn = page.locator(".resource-card", { hasText: "Saryn Prime" });
    await expect(saryn).toBeVisible({ timeout: 90_000 });
    await expect(saryn.locator("[data-foundry-vaulted]")).toHaveCount(0);
  });
});
