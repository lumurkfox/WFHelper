import { expect, test } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
} from "./electronTestHarness";

type MainState = { wfmSettingsOpenedUrls: string[] };

test("signed-out Market opens WFM account settings", async () => {
  const harness = await launchElectronTestHarness("wfh-wfm-settings-link-");
  try {
    const { app, page } = harness;
    await page.locator('#sidebar [data-view="market"]').click();
    await expect(page.locator("#market-email")).toBeVisible();

    await evaluateInMain(app, ({ shell }) => {
      const state = globalThis as unknown as MainState;
      state.wfmSettingsOpenedUrls = [];
      shell.openExternal = async (url) => {
        state.wfmSettingsOpenedUrls.push(url);
      };
    });

    await page.getByRole("button", { name: "WFM account settings", exact: true }).click();
    await expect
      .poll(() =>
        evaluateInMain(app, () => (globalThis as unknown as MainState).wfmSettingsOpenedUrls),
      )
      .toEqual(["https://warframe.market/settings"]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
