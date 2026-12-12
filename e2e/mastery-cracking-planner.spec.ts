import { expect, test } from "@playwright/test";

import {
  DB_GET_ITEM_DATABASE,
  DB_GET_MASTERY,
  DB_GET_RELIC_DATABASE,
  DB_GET_WORLD_STATE,
} from "../config/shared/ipcChannels";
import type { ItemDbEntry } from "../src/types/inventory";
import type { RelicDatabase } from "../src/types/relics";
import type { WorldState } from "../src/types/world";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

const rifle = "/Lotus/Weapons/Tenno/Rifle/BratonPrime";
const barrel = {
  uniqueName: "/Lotus/Types/Recipes/BratonPrimeBarrel",
  name: "Braton Prime Barrel",
};
const stock = { uniqueName: "/Lotus/Types/Recipes/BratonPrimeStock", name: "Braton Prime Stock" };
const receiver = { uniqueName: "/Lotus/Types/Recipes/RifleReceiver", name: "Rifle Receiver" };
const parts = [barrel, stock, receiver];
const weapon = {
  name: "Braton Prime",
  category: "Primary",
  isPrime: true,
  imageUrl: null,
  components: parts.map((part) => ({ ...part, itemCount: 1, ownedCount: 0 })),
};

const itemDb: Record<string, ItemDbEntry> = {
  [rifle]: {
    ...weapon,
    masterable: true,
    recipe: {
      buildPrice: 15_000,
      buildTime: 43_200,
      num: 1,
      ingredients: parts.map(({ uniqueName }) => ({ uniqueName, count: 1 })),
    },
  },
  [barrel.uniqueName]: { name: barrel.name },
  [stock.uniqueName]: { name: stock.name },
  [receiver.uniqueName]: {
    name: receiver.name,
    drops: [{ location: "Gabii (Ceres)", rotation: "A", chance: 7.5 }],
  },
};

const totals = { total: 1, mastered: 0, inProgress: 0, missing: 1 };
const mastery = {
  items: [
    {
      ...weapon,
      internalName: rifle,
      categoryLabel: "Primary",
      status: "missing",
      rank: 0,
      maxRank: 30,
      masteryReq: 0,
      vaulted: false,
      tradable: true,
      description: "",
      masteryXpRemaining: 3_000,
      currentlyOwned: false,
      drops: [],
      wikiaUrl: null,
    },
  ],
  stats: {
    ...totals,
    byCategory: { Primary: totals },
    profileMastery: { rank: 12, totalXp: 1_000_000 },
  },
};

const axi = "/Lotus/Types/Game/Projections/AxiA1_intact";
const neoIntact = "/Lotus/Types/Game/Projections/NeoB2_intact";
const axiLocations = [
  {
    location: "Eris/Phalan (Interception), Rotation B",
    type: "Axi A21 Relic",
    chance: 14.29,
    rarity: "Uncommon",
  },
  {
    location: "Eris/Sporid (Interception), Rotation C",
    type: "Axi A21 Relic",
    chance: 14.29,
    rarity: "Uncommon",
  },
  {
    location: "Lua/Apollo (Disruption), Rotation B",
    type: "Axi A21 Relic",
    chance: 14.29,
    rarity: "Uncommon",
  },
  {
    location: "Eris/Zabala (Survival), Rotation C",
    type: "Axi A21 Relic",
    chance: 12.5,
    rarity: "Uncommon",
  },
].map((drop) => {
  const [location, rotation] = drop.location.split(", Rotation ");
  return { location, rotation, chance: drop.chance };
});
const rotationHint = "Rotation is the reward tier for a stage of an endless mission (A, B, C).";
const relics: RelicDatabase = { groups: {}, byUniqueName: {} };
for (const { tier, code, intact, part, vaulted, dropLocations } of [
  {
    tier: "Axi",
    code: "A1",
    intact: axi,
    part: barrel,
    vaulted: false,
    dropLocations: axiLocations,
  },
  { tier: "Neo", code: "B2", intact: neoIntact, part: stock, vaulted: true, dropLocations: [] },
]) {
  const key = `${tier} ${code}`;
  const rewards = [{ ...part, rarity: "common", chance: 25.33, urlName: null, ducats: 15 }];
  relics.groups[key] = {
    key,
    name: key,
    tier,
    code,
    imageUrl: null,
    vaulted,
    dropLocations,
    ...(dropLocations.length
      ? { dropLocationTotal: dropLocations.length, dropLocationsOutdated: true }
      : {}),
    qualities: { intact: { uniqueName: intact, rewards } },
  };
  relics.byUniqueName[intact] = { groupKey: key, quality: "intact" };
}

function fissureWorld(): WorldState {
  const expiry = new Date(Date.now() + 86_400_000).toISOString();
  function fissure(tier: string, missionType: string, isHard = false) {
    const id = `${tier}-${missionType}`;
    return { id, tier, missionType, node: id, expiry, isHard, expired: false, isStorm: false };
  }
  return {
    vaultTrader: { inventory: [{ uniqueName: neoIntact }] },
    fissures: [
      fissure("Axi", "Survival"),
      fissure("Axi", "Capture", true),
      fissure("Omnia", "Disruption"),
      fissure("Requiem", "Rescue"),
    ],
  };
}

async function withPlannedCracking(
  relicDatabase: RelicDatabase | null,
  run: (page: ElectronTestHarness["page"]) => Promise<void>,
) {
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-mastery-cracking-", {
      inventory: { Suits: [], LevelKeys: [{ ItemType: axi, ItemCount: 2 }] },
      storage: { "mastery.pinnedItems": JSON.stringify([rifle]) },
    });
    const { app, page } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, fixtures) => {
        for (const [channel, data] of Object.entries(fixtures)) {
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, () => data);
        }
      },
      {
        [DB_GET_ITEM_DATABASE]: itemDb,
        [DB_GET_MASTERY]: mastery,
        [DB_GET_RELIC_DATABASE]: relicDatabase,
        [DB_GET_WORLD_STATE]: fissureWorld(),
      },
    );
    await page.reload();
    await setLayoutViewport(page, 1440, 1100);
    await openView(page, "mastery");
    await page.locator('[data-tour="mastery-view-tabs"] [data-tour-tab="planned"]').click();

    await run(page);
  } finally {
    await closeElectronTestHarness(harness);
  }
}

test("Planned groups relics by ownership, ranks fissures and shows relic and part sources", async () => {
  test.setTimeout(180_000);
  await withPlannedCracking(relics, async (page) => {
    const planner = page.getByTestId("cracking-planner");
    await expect(planner).toBeVisible({ timeout: 30_000 });
    const owned = planner.locator(
      '[data-testid="cracking-era"][data-era="Axi"][data-owned="true"]',
    );
    const row = owned.getByTestId("cracking-relic");
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-relic-key", "Axi A1");
    await expect(row).toContainText(barrel.name);
    const farm = row.getByTestId("cracking-relic-farm");
    await expect(farm).toHaveText("Phalan (Eris) · Rot B · 14.29% +3 more · older data");
    await expect(farm).toHaveAttribute(
      "title",
      `Where to farm\nPhalan (Eris) · Rot B · 14.29%\nSporid (Eris) · Rot C · 14.29%\nApollo (Lua) · Rot B · 14.29%\n+1 more\nFrom older game data, may have changed\n${rotationHint}`,
    );

    const fissures = owned.getByTestId("cracking-fissure");
    await expect(fissures).toHaveCount(3);
    const axiFissures = owned.locator('[data-fissure-tier="axi"]');
    await expect(axiFissures.locator("strong")).toHaveText(["Capture", "Survival"]);
    await expect(axiFissures.first().getByTitle("Steel Path")).toHaveText("SP");
    await expect(owned.locator('[data-fissure-tier="omnia"]')).toContainText("Disruption");

    const toggle = planner.getByTestId("cracking-not-owned-toggle");
    const neoRow = planner.locator('[data-relic-key="Neo B2"]');
    await expect(toggle).toContainText("(1)");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(neoRow).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(neoRow).toBeVisible();
    await expect(neoRow).toContainText(stock.name);
    await expect(neoRow.getByTestId("cracking-relic-farm")).toHaveText(
      "Not farmable now · Varzia sells it this week",
    );
    const neo = planner.locator('[data-testid="cracking-era"][data-era="Neo"][data-owned="false"]');
    await expect(neo.getByTestId("cracking-fissure")).toHaveAttribute("data-fissure-tier", "omnia");

    const nonRelic = planner.getByTestId("cracking-nonrelic");
    await expect(nonRelic).toBeVisible();
    const entry = nonRelic.getByTestId("cracking-nonrelic-part");
    await expect(entry).toContainText("Rifle Receiver → Braton Prime");
    await expect(entry).toContainText("Gabii (Ceres) · Rot A · 7.5%");

    await row.click();
    await expect(page.locator("[data-relic-detail]")).toBeVisible({ timeout: 30_000 });
    const locations = page.getByTestId("relic-drop-locations");
    await expect(locations).toBeVisible();
    const sources = locations.getByTestId("relic-drop-location");
    await expect(sources).toHaveCount(axiLocations.length);
    await expect(sources).toContainText([
      "Phalan (Eris) · Rot B · 14.29%",
      "Sporid (Eris) · Rot C · 14.29%",
      "Apollo (Lua) · Rot B · 14.29%",
      "Zabala (Eris) · Rot C · 12.5%",
    ]);
    await expect(locations.getByText("From older game data, may have changed")).toBeVisible();
    await expect(locations.getByText(rotationHint)).toBeVisible();
  });
});

for (const { state, database } of [
  { state: "unavailable", database: null },
  { state: "empty", database: { groups: {}, byUniqueName: {} } },
]) {
  test(`Planned shows a load error when the relic database is ${state}`, async () => {
    test.setTimeout(180_000);
    await withPlannedCracking(database, async (page) => {
      const planner = page.getByTestId("cracking-planner");
      await expect(planner.getByTestId("cracking-load-error")).toBeVisible({ timeout: 30_000 });
      await expect(planner.getByTestId("cracking-loading")).toBeHidden();
      await expect(planner.getByTestId("cracking-nonrelic")).toBeHidden();
    });
  });
}
