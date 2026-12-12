import { expect, test } from "@playwright/test";

import { wfcdRelicRelease } from "../tests/fixtures/wfcdRelicRelease";
import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { createOfflineScenario } from "./offlineScenario";

const INVENTED_RELIC = "/Lotus/Types/Game/Projections/T4VoidProjectionZetaPrimeZ99Bronze";
const DOWNLOADED_VERSION = "1.1299.0";

test("newer downloaded relic data shows a relic the bundle lacks", async () => {
  test.setTimeout(180_000);
  const routes = wfcdRelicRelease(DOWNLOADED_VERSION, {
    uniqueName: INVENTED_RELIC,
    name: "Axi Z99 Intact",
    vaulted: false,
    drops: [],
    rewards: [
      {
        chance: 2,
        rarity: "Rare",
        item: {
          uniqueName: "/Lotus/Types/Recipes/ZetaPrimeBlueprint",
          name: "Zeta Prime Blueprint",
        },
      },
    ],
  });
  const scenario = createOfflineScenario("world-darvo", [
    ...Array.from(routes, ([url, body]) => ({
      pattern: "^" + url.replace(/[.?]/g, "\\$&") + "$",
      status: 200,
      body,
    })),
    // Settings > About asks for its supporters panel.
    {
      pattern: "^https://api\\.wfhelper\\.com/v1/supporters(?:\\?|$)",
      status: 503,
      body: { error: "fixture_unavailable" },
    },
  ]);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-relic-data-", {
      ...scenario,
      userDataFiles: {
        "wfcd-feed/index.json": {
          version: null,
          categories: {},
          pending: { version: DOWNLOADED_VERSION, seenAt: scenario.now - 25 * 60 * 60 * 1000 },
        },
      },
      inventory: { Suits: [], LevelKeys: [{ ItemType: INVENTED_RELIC, ItemCount: 2 }] },
    });
    const { page } = harness;
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "relics");

    // Main applies the download a few seconds after startup and pushes relic-db-updated.
    await expect(page.locator(".relic-row-name")).toHaveText(["Axi Z99"], { timeout: 60_000 });
    await page.screenshot({ path: test.info().outputPath("relics-downloaded.png") });

    await openView(page, "settings");
    await page.locator('#content .view.active [data-tour-tab="about"]').click();
    const row = page.locator('[data-credit="relic-data"]');
    await expect(row).toContainText(`${DOWNLOADED_VERSION}, updated`);
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("about-relic-data.png") });

    scenario.assertNoUnexpectedRequests();
  } finally {
    await closeElectronTestHarness(harness);
    scenario.dispose();
  }
});
