import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  type ElectronTestHarness,
} from "./electronTestHarness";

test.describe("Beta updates setting", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-beta-updates-e2e-");
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  const betaToggle = () => page.locator('[data-setting="beta-updates"] input[type=checkbox]');

  async function openGeneralTab(): Promise<void> {
    await page.locator('#sidebar [data-view="settings"]').click();
    await page.locator('[data-tour-tab="general"]').click();
  }

  test("is off by default and an opt-in survives a reload", async () => {
    await openGeneralTab();
    await expect(betaToggle()).toHaveCount(1);
    await expect(betaToggle()).not.toBeChecked();
    await expect(page.locator('[data-setting="beta-updates"]')).toContainText("Beta updates");

    await betaToggle().click();
    await page.waitForTimeout(300);

    await page.reload();
    await page.waitForSelector("#sidebar");
    await openGeneralTab();
    await expect(betaToggle()).toBeChecked();
  });
});
