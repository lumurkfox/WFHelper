import { expect, test } from "@playwright/test";

import { DB_GET_RELIC_DATABASE, DB_GET_WORLD_STATE } from "../config/shared/ipcChannels";
import type { RelicDatabase, RelicReward } from "../src/types/relics";
import type { WorldState } from "../src/types/world";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

const forma: RelicReward = {
  name: "Forma Blueprint",
  uniqueName: "/Lotus/Types/Recipes/Components/FormaBlueprint",
  rarity: "Common",
  chance: 100,
  urlName: "forma_blueprint",
  ducats: null,
};
const shared: RelicReward = {
  name: "Shared Prime Chassis",
  uniqueName: "/Lotus/Types/Items/MiscItems/SharedPrimeChassis",
  rarity: "Uncommon",
  chance: 11,
  urlName: "shared_prime_chassis",
  ducats: 45,
};
const exclusive: RelicReward = {
  name: "Exclusive Prime Systems",
  uniqueName: "/Lotus/Types/Items/MiscItems/ExclusivePrimeSystems",
  rarity: "Rare",
  chance: 2,
  urlName: "exclusive_prime_systems",
  ducats: 100,
};

const relics: RelicDatabase = { groups: {}, byUniqueName: {} };
const inventory = { Suits: [], LevelKeys: [] as { ItemType: string; ItemCount: number }[] };

function addRelic(code: string, vaulted: boolean, part?: RelicReward) {
  const key = `Lith ${code}`;
  const uniqueName = `/Lotus/Types/Game/Projections/${code}_intact`;
  const rewards = part ? [part, { ...forma, chance: 100 - part.chance }] : [forma];
  relics.groups[key] = {
    key,
    name: key,
    tier: "Lith",
    code,
    vaulted,
    imageUrl: null,
    qualities: { intact: { uniqueName, rewards } },
  };
  relics.byUniqueName[uniqueName] = { groupKey: key, quality: "intact" };
  inventory.LevelKeys.push({ ItemType: uniqueName, ItemCount: 1 });
}

// Scarcity outranks drop chance. The account owns each relic but neither part.
addRelic("A1", true);
addRelic("B2", false, { ...shared, chance: 25 });
addRelic("C3", true, exclusive);
addRelic("D4", true, shared);

// Varzia sells A1, whose only reward is Forma, so the need order stays put.
const world: WorldState = {
  vaultTrader: { inventory: [{ uniqueName: "/Lotus/Types/Game/Projections/A1_intact" }] },
};

test("Need chance ranks relics by scarcity and shows the chance of a needed drop", async () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-relic-need-", { inventory });
    const { app, page } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, fixtures) => {
        for (const [channel, data] of Object.entries(fixtures)) {
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, () => data);
        }
      },
      { [DB_GET_RELIC_DATABASE]: relics, [DB_GET_WORLD_STATE]: world },
    );
    await page.reload();
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "relics");

    const sort = page.locator('[data-tour="relic-filters"] .sort-control-select');
    await sort.selectOption({ label: "Need chance" });
    const cards = page.locator(".relic-compact-card");
    await expect(cards.locator(".relic-row-name")).toHaveText([
      "Lith C3",
      "Lith D4",
      "Lith B2",
      "Lith A1",
    ]);

    const badges = ["Vault-only · 2%", "Also unvaulted · 11%", "Farmable · 25%"];
    for (const [index, label] of badges.entries()) {
      const badge = cards.nth(index).locator(".relic-status-tag").filter({ hasText: "%" });
      await expect(badge).toHaveText(label);
      await expect(badge).toHaveAttribute("title", /\S/);
    }
    await expect(cards.last().locator(".relic-status-tag")).toHaveCount(1);

    // A vaulted relic Varzia sells this week says so; other vaulted relics do not.
    const varzia = cards.last().locator("[data-relic-varzia]");
    await expect(varzia).toHaveText("At Varzia");
    await expect(varzia).toHaveAttribute("title", "Not farmable now · Varzia sells it this week");
    await expect(cards.first().locator("[data-relic-varzia]")).toHaveCount(0);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
