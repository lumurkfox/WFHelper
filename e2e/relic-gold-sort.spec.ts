import { expect, test, type Page } from "@playwright/test";

import { DB_GET_RELIC_DATABASE } from "../config/shared/ipcChannels";
import { WFM_PRICE_BASIS } from "../config/shared/wfmStats";
import type { RelicDatabase, RelicQuality, RelicReward } from "../src/types/relics";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

// Each relic's gold part and its total value disagree, so the gold sort has to
// pick a different order from the platinum one: A1 has the dearest commons,
// C3 the dearest gold part.
const PRICES: Record<string, number> = {
  a1_common: 60,
  a1_uncommon: 40,
  a1_gold: 15,
  b2_common: 5,
  b2_uncommon: 5,
  b2_gold: 45,
  c3_common: 2,
  c3_uncommon: 2,
  c3_gold: 90,
};

function reward(slug: string, rarity: string, chance: number): RelicReward {
  return { name: slug, rarity, chance, urlName: slug, ducats: null };
}

const relics: RelicDatabase = { groups: {}, byUniqueName: {} };
const inventory = { Suits: [], LevelKeys: [] as { ItemType: string; ItemCount: number }[] };
for (const code of ["A1", "B2", "C3"]) {
  const key = `Lith ${code}`;
  const id = code.toLowerCase();
  const quality: RelicQuality = "intact";
  const uniqueName = `/Lotus/Types/Game/Projections/${code}_${quality}`;
  relics.groups[key] = {
    key,
    name: key,
    tier: "Lith",
    code,
    imageUrl: null,
    qualities: {
      [quality]: {
        uniqueName,
        rewards: [
          reward(`${id}_common`, "Common", 76),
          reward(`${id}_uncommon`, "Uncommon", 22),
          reward(`${id}_gold`, "Rare", 2),
        ],
      },
    },
  };
  relics.byUniqueName[uniqueName] = { groupKey: key, quality };
  inventory.LevelKeys.push({ ItemType: uniqueName, ItemCount: 1 });
}

test.describe("relic planner gold part sort", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness | undefined;
  let page: Page;

  test.beforeAll(async () => {
    const generatedAt = Date.now();
    harness = await launchElectronTestHarness("wfh-relic-gold-", {
      inventory,
      // Relic values read only cached prices, which the startup snapshot fills.
      userDataFiles: {
        "snapshot-cache.json": {
          version: 1,
          generatedAt,
          prices: Object.fromEntries(
            Object.entries(PRICES).map(([slug, median]) => [
              slug,
              { status: "ok", median, timestamp: generatedAt, priceBasis: WFM_PRICE_BASIS },
            ]),
          ),
          meta: {},
          orderSummaries: {},
        },
      },
    });
    await evaluateInMain(
      harness.app,
      ({ ipcMain }, payload) => {
        ipcMain.removeHandler(payload.channel);
        ipcMain.handle(payload.channel, () => payload.data);
      },
      { channel: DB_GET_RELIC_DATABASE, data: relics },
    );
    page = harness.page;
    await page.reload();
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "relics");
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("orders relics by their gold part's price and shows it on each card", async () => {
    const sort = page.locator('[data-tour="relic-filters"] .sort-control-select');
    const names = page.locator(".relic-row-name");
    const goldTags = page.locator("[data-relic-gold-plat]");
    await expect(names).toHaveText(["Lith A1", "Lith B2", "Lith C3"]);
    await expect(goldTags).toHaveCount(0);

    await sort.selectOption("gold");
    await expect(names).toHaveText(["Lith C3", "Lith B2", "Lith A1"], { timeout: 30_000 });
    await expect(goldTags).toHaveText([
      "Gold part: 90 plat",
      "Gold part: 45 plat",
      "Gold part: 15 plat",
    ]);
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath("relic-gold-sort-desc.png"),
    });

    // Platinum value ranks A1 first, so the gold order is not the value order.
    await sort.selectOption("ev");
    await expect(names.first()).toHaveText("Lith A1");
    await expect(goldTags).toHaveCount(0);
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath("relic-ev-sort.png"),
    });
  });
});
