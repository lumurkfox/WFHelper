import { expect, test, type Page } from "@playwright/test";

import { DB_GET_RELIC_DATABASE } from "../config/shared/ipcChannels";
import type { RelicDatabase, RelicQuality, RelicReward } from "../src/types/relics";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  writeHarnessInventory,
  type ElectronTestHarness,
} from "./electronTestHarness";

const SOURCE_REWARDS: RelicReward[] = [
  { name: "Rare Drop", rarity: "Rare", chance: 2, urlName: "rare_drop", ducats: 100 },
  { name: "Uncommon A", rarity: "Uncommon", chance: 11, urlName: "uncommon_a", ducats: 45 },
  { name: "Uncommon B", rarity: "Uncommon", chance: 11, urlName: "uncommon_b", ducats: 45 },
  { name: "Common A", rarity: "Common", chance: 25.33, urlName: "common_a", ducats: 15 },
  { name: "Common B", rarity: "Common", chance: 25.33, urlName: "common_b", ducats: 15 },
  { name: "Common C", rarity: "Common", chance: 25.33, urlName: "common_c", ducats: 15 },
];

const relics: RelicDatabase = { groups: {}, byUniqueName: {} };
const inventory = { Suits: [], LevelKeys: [] as { ItemType: string; ItemCount: number }[] };
const key = "Lith Z9";
relics.groups[key] = { key, name: key, tier: "Lith", code: "Z9", imageUrl: null, qualities: {} };
for (const quality of ["intact", "exceptional", "flawless", "radiant"] as RelicQuality[]) {
  const uniqueName = `/Lotus/Types/Game/Projections/Z9_${quality}`;
  relics.groups[key].qualities[quality] = { uniqueName, rewards: SOURCE_REWARDS };
  relics.byUniqueName[uniqueName] = { groupKey: key, quality };
  inventory.LevelKeys.push({ ItemType: uniqueName, ItemCount: 4 });
}

test("a relic card lists its drops common to rare, the way the game does", async () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-relic-reward-order-", { inventory });
    const { app, page } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, payload) => {
        ipcMain.removeHandler(payload.channel);
        ipcMain.handle(payload.channel, () => payload.data);
      },
      { channel: DB_GET_RELIC_DATABASE, data: relics },
    );
    await page.reload();
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "relics");

    const icons = page.locator(".relic-reward-preview-icon");
    await expect(icons).toHaveCount(6, { timeout: 30_000 });
    // The tooltip leads with the reward name, so the order reads off the titles.
    const titles = await icons.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("title") ?? ""),
    );
    expect(titles).toEqual([
      "Common A (Common, 25.33%)",
      "Common B (Common, 25.33%)",
      "Common C (Common, 25.33%)",
      "Uncommon A (Uncommon, 11%)",
      "Uncommon B (Uncommon, 11%)",
      "Rare Drop (Rare, 2%)",
    ]);

    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath("relic-reward-order.png"),
    });
  } finally {
    await closeElectronTestHarness(harness);
  }
});

const FRAME = "/Lotus/Powersuits/Mag/MagPrime";
const KEY_RELIC = "Lith M1";
const KEY_RELIC_UNIQUE = "/Lotus/Types/Game/Projections/M1_intact";

interface FramePart {
  uniqueName: string;
  name: string;
}

/** Two named Mag Prime components from the shipped item database, so the fixture
 *  follows whatever the database spells today. */
async function readFrameParts(page: Page): Promise<FramePart[]> {
  const parts = await page.evaluate(async (frame) => {
    const db = (await window.api.getItemDatabase()) as unknown as Record<
      string,
      { name?: string; components?: Array<{ uniqueName?: string }> }
    >;
    const found: Array<{ uniqueName: string; name: string }> = [];
    for (const component of db[frame]?.components ?? []) {
      const uniqueName = component.uniqueName;
      const name = uniqueName ? db[uniqueName]?.name : undefined;
      // The frame's own blueprint reads as held once the frame is owned, so only
      // its components can stand for a part the frame no longer needs.
      if (uniqueName && name && !uniqueName.endsWith("/MagPrimeBlueprint")) {
        found.push({ uniqueName, name });
      }
    }
    return found;
  }, FRAME);
  expect(parts.length, "the item database names fewer than two Mag Prime parts").toBeGreaterThan(1);
  return parts;
}

test("the relic planner keys its reward marks, and the key matches the icons", async () => {
  test.setTimeout(240_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-relic-reward-key-", {
      inventory: { Suits: [] },
    });
    const { app, page } = harness;
    const [covered, held] = await readFrameParts(page);

    // A maxed Mag Prime masters the frame, so its unowned part reads "not needed";
    // the loose copy of the other part reads "owned".
    writeHarnessInventory(harness, {
      Suits: [{ ItemType: FRAME, ItemId: { $oid: "a1" }, XP: 1_000_000 }],
      MiscItems: [{ ItemType: held.uniqueName, ItemCount: 1 }],
      LevelKeys: [{ ItemType: KEY_RELIC_UNIQUE, ItemCount: 1 }],
    });
    const relics: RelicDatabase = {
      groups: {
        [KEY_RELIC]: {
          key: KEY_RELIC,
          name: KEY_RELIC,
          tier: "Lith",
          code: "M1",
          imageUrl: null,
          qualities: {
            intact: {
              uniqueName: KEY_RELIC_UNIQUE,
              rewards: [
                {
                  name: covered.name,
                  uniqueName: covered.uniqueName,
                  rarity: "Common",
                  chance: 25.33,
                  urlName: null,
                  ducats: 15,
                },
                { name: held.name, rarity: "Common", chance: 25.33, urlName: null, ducats: 15 },
                {
                  name: "Fixture Needed Part",
                  rarity: "Uncommon",
                  chance: 11,
                  urlName: null,
                  ducats: 45,
                },
              ],
            },
          },
        },
      },
      byUniqueName: { [KEY_RELIC_UNIQUE]: { groupKey: KEY_RELIC, quality: "intact" } },
    };
    await evaluateInMain(
      app,
      ({ ipcMain }, payload) => {
        ipcMain.removeHandler(payload.channel);
        ipcMain.handle(payload.channel, () => payload.data);
      },
      { channel: DB_GET_RELIC_DATABASE, data: relics },
    );
    await page.reload();
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "relics");

    const legend = page.locator("[data-relic-reward-legend]");
    const realOwned = page.locator(".relic-reward-preview-icon.owned");
    const realNotNeeded = page.locator(".relic-reward-preview-icon.notNeeded");
    await expect(realNotNeeded).toHaveCount(1, { timeout: 60_000 });
    await expect(realOwned).toHaveCount(1);

    await expect(legend).toBeVisible();
    await expect(legend).toHaveAttribute("aria-label", "Reward icon key");
    await expect(legend.locator("[data-reward-legend-label]")).toHaveText([
      "Owned",
      "Not needed",
      "Needed or resource",
    ]);
    await expect(legend.locator("[data-reward-legend-mark]")).toHaveCount(3);
    // Top of the grid section, which cannot collapse or hide, unlike the filters.
    expect(
      await legend.evaluate((node) =>
        node.closest("[data-layout-section]")?.getAttribute("data-layout-section"),
      ),
    ).toBe("relics.grid");
    await expect(legend.locator(".sr-only").first()).toHaveText(
      ": You have this reward in your inventory",
    );

    // The swatches are the same component as the icons, so they must paint alike.
    const paint = (locator: ReturnType<Page["locator"]>) =>
      locator.first().evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          borderStyle: style.borderTopStyle,
          borderColor: style.borderTopColor,
          background: style.backgroundColor,
        };
      });
    const swatch = (mark: string) =>
      legend.locator(`[data-reward-legend-mark="${mark}"] .reward-mark`);
    const dashed = await paint(realNotNeeded);
    expect(dashed.borderStyle).toBe("dashed");
    expect(await paint(swatch("notNeeded"))).toEqual(dashed);
    const solid = await paint(realOwned);
    expect(solid.borderStyle).toBe("solid");
    expect(await paint(swatch("held"))).toEqual(solid);
    expect(await paint(swatch("needed"))).toEqual(
      await paint(page.locator(".relic-reward-preview-icon:not(.owned):not(.notNeeded)")),
    );
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath("relic-reward-key.png"),
    });

    // Without an inventory every icon is plain, so there is nothing to explain.
    await evaluateInMain(
      app,
      ({ BrowserWindow }, url) => {
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL() === url)
          ?.webContents.send("inventory-updated", null);
      },
      page.url(),
    );
    await expect(legend).toHaveCount(0);
    await expect(page.locator(".relic-reward-preview-icon")).toHaveCount(3);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
