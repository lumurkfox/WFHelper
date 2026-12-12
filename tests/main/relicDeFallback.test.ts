import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WfcdCategoryOverride } from "../../services/bundledGameData";
import { formatRelicDropLocation } from "../../src/lib/relic/relicDropLocations";

const RELIC_PATH = "/Lotus/Types/Game/Projections/";
const BLADE = "/Lotus/Types/Recipes/Weapons/WeaponParts/FixtureDeBlade";
const LOCAL_ITEMS: Record<
  string,
  { name: string; ducats: number | null; imageUrl: string | null }
> = {
  [BLADE]: { name: "Fixture De Blade", ducats: 45, imageUrl: "https://img.test/blade.png" },
  "/Lotus/Types/Items/MiscItems/FixtureDeForma": {
    name: "Fixture Forma",
    ducats: null,
    imageUrl: null,
  },
  "/Lotus/Types/Recipes/Components/FormaBlueprint": {
    name: "Forma Blueprint",
    ducats: null,
    imageUrl: null,
  },
  "/Lotus/Types/Recipes/Weapons/WeaponParts/FixtureDeGuard": {
    name: "Fixture De Guard",
    ducats: 25,
    imageUrl: null,
  },
  "/Lotus/Types/Recipes/WarframeRecipes/FixtureFramePrimeHelmetComponent": {
    name: "Fixture Frame Prime Neuroptics",
    ducats: null,
    imageUrl: null,
  },
  "/Lotus/Types/Recipes/WarframeRecipes/FixtureLensPrimeComponent": {
    name: "Fixture Lens Prime",
    ducats: 25,
    imageUrl: "https://img.test/lens.png",
  },
};
// Only a name lookup would find this; the fallback must not consult it.
const NAMED_ITEMS: Record<string, { name: string; ducats: number | null; imageUrl: null }> = {
  "fixture frame prime blueprint": {
    name: "Fixture Frame Prime Blueprint",
    ducats: 100,
    imageUrl: null,
  },
};

const state = vi.hoisted(() => ({ relics: null as Record<string, unknown> | null }));

vi.mock("../../services/publicExportSource", () => ({
  getOverlay: () =>
    state.relics ? { exports: { ExportRelics: state.relics }, images: null } : null,
}));

vi.mock("../../services/itemDatabase", () => ({
  localizedNameFields: () => ({}),
  lookupItem: (uniqueName: string) => LOCAL_ITEMS[uniqueName] ?? null,
  lookupItemByNameOrSlug: (name: string | null) =>
    name ? { uniqueName: `/Fixture/${name}`, item: NAMED_ITEMS[name.toLowerCase()] ?? {} } : null,
  toIconMirrorUrl: (url: string) => url,
}));

const SUFFIXES = ["Bronze", "Silver", "Gold", "Platinum"] as const;
// A real relic deck: three commons, two uncommons, one rare.
const REWARDS = [
  { rewardName: "/Lotus/StoreItems/Types/Items/MiscItems/FixtureDeForma", rarity: "COMMON" },
  {
    rewardName: "/Lotus/StoreItems/Types/Recipes/Weapons/WeaponParts/FixtureDeBlade",
    rarity: "UNCOMMON",
  },
  { rewardName: "/Lotus/StoreItems/Types/Missing/NotInTheItemDatabase", rarity: "RARE" },
  {
    rewardName: "/Lotus/StoreItems/Types/Recipes/Weapons/WeaponParts/FixtureDeGuard",
    rarity: "UNCOMMON",
  },
  { rewardName: "/Lotus/StoreItems/Types/Missing/CommonPartOne", rarity: "COMMON" },
  { rewardName: "/Lotus/StoreItems/Types/Missing/CommonPartTwo", rarity: "COMMON" },
];

function deRelic(name: string, stem: string, rewards = REWARDS) {
  return SUFFIXES.map((suffix) => {
    const uniqueName = `${RELIC_PATH}${stem}${suffix}`;
    return [uniqueName, { uniqueName, name: `${name} Relic`, relicRewards: rewards }] as const;
  });
}

async function loadDatabase() {
  vi.resetModules();
  const { getRelicDatabase } = await import("../../services/relicService");
  return getRelicDatabase();
}

describe("DE-only relic fallback", () => {
  beforeEach(() => {
    state.relics = null;
  });

  it("prefers feed relics over legacy relics and legacy over bundled, with DE filling gaps", async () => {
    vi.resetModules();
    const { readWfcdItems, readWfcdVersion, setWfcdCategoryOverride } =
      await import("../../services/bundledGameData");
    const { getRelicDatabase, getRelicDataInfo, invalidateRelicDatabase, setDownloadedRelics } =
      await import("../../services/relicService");
    const bundled = readWfcdItems(["Relics"]);
    const sample = bundled[0];
    const feedOnly = {
      ...sample,
      name: "Axi Z99 Intact",
      uniqueName: `${RELIC_PATH}FeedZ99Bronze`,
    };
    const shared = { ...sample, name: "Neo Z97 Intact", uniqueName: `${RELIC_PATH}FeedZ97Bronze` };
    const legacyShared = { ...shared, uniqueName: `${RELIC_PATH}LegacyZ97Bronze` };
    const legacyOnly = {
      ...sample,
      name: "Meso Z95 Intact",
      drops: undefined,
      dropCount: 3,
      uniqueName: `${RELIC_PATH}LegacyZ95Bronze`,
    };
    state.relics = Object.fromEntries([
      ...deRelic("Neo Z97", "T3VoidProjectionFixtureZ97"),
      ...deRelic("Lith Z96", "T1VoidProjectionFixtureZ96"),
    ]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-relics-"));
    const override: WfcdCategoryOverride = {
      file: path.join(dir, "Relics.json"),
      version: "1.1299.0",
      publishedAt: "2026-09-20T08:00:00.000Z",
    };
    try {
      const legacy = {
        version: "1.1300.0",
        publishedAt: "2026-09-19T08:00:00.000Z",
        relics: [legacyShared, legacyOnly],
      };
      setDownloadedRelics(legacy);
      const legacyGroups = getRelicDatabase().groups;
      expect(Object.keys(legacyGroups).sort()).toEqual(["Lith Z96", "Meso Z95", "Neo Z97"]);
      expect(legacyGroups["Meso Z95"].dropLocations).toBeUndefined();
      expect(legacyGroups["Meso Z95"].dropLocationTotal).toBeUndefined();
      expect(legacyGroups["Meso Z95"].dropLocationsOutdated).toBeUndefined();
      expect(legacyGroups["Neo Z97"].qualities.intact.uniqueName).toBe(legacyShared.uniqueName);
      expect(legacyGroups["Lith Z96"].qualities.intact.uniqueName).toBe(
        `${RELIC_PATH}T1VoidProjectionFixtureZ96Bronze`,
      );
      expect(getRelicDataInfo()).toEqual({
        source: "downloaded",
        version: legacy.version,
        publishedAt: legacy.publishedAt,
      });
      fs.writeFileSync(override.file, JSON.stringify([...bundled, feedOnly, shared]));
      setWfcdCategoryOverride("Relics", override);
      invalidateRelicDatabase();
      const { groups } = getRelicDatabase();
      expect(groups["Meso Z95"]).toBeUndefined();
      expect(groups["Axi Z99"].qualities.intact.uniqueName).toBe(feedOnly.uniqueName);
      expect(groups["Neo Z97"].qualities.intact.uniqueName).toBe(shared.uniqueName);
      expect(groups["Lith Z96"].qualities.intact.uniqueName).toBe(
        `${RELIC_PATH}T1VoidProjectionFixtureZ96Bronze`,
      );
      expect(getRelicDataInfo()).toEqual({
        source: "downloaded",
        version: override.version,
        publishedAt: override.publishedAt,
      });
    } finally {
      setWfcdCategoryOverride("Relics", null);
      setDownloadedRelics(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(getRelicDataInfo()).toEqual({
      source: "bundled",
      version: readWfcdVersion(),
      publishedAt: null,
    });
  });

  it("splits and parses a rotation from a real bundled relic", async () => {
    const db = await loadDatabase();
    const drop = db.groups["Axi A21"].dropLocations?.find(
      (row) => row.location === "Eris/Phalan (Interception)" && row.rotation === "C",
    );
    expect(drop).toEqual({ location: "Eris/Phalan (Interception)", rotation: "C", chance: 14.29 });
    if (!drop) throw new Error("Expected the Phalan rotation C drop");
    expect(formatRelicDropLocation(drop, (key) => key)).toMatchObject({
      node: "Phalan",
      planet: "Eris",
      mission: "Interception",
    });
  });

  it.each(["equal", "different", "zero", "missing"] as const)(
    "uses the bundled drop locations and marks their age based on the downloaded count (%s)",
    async (count) => {
      vi.resetModules();
      const { readWfcdItems } = await import("../../services/bundledGameData");
      const { getRelicDatabase, setDownloadedRelics } = await import("../../services/relicService");
      const relic = readWfcdItems(["Relics"]).find((row) => row.name === "Axi A21 Intact");
      if (!relic?.drops) throw new Error("Expected drops for Axi A21 Intact");
      const rawCount = relic.drops.length;
      const dropCount = { equal: rawCount, different: rawCount + 1, zero: 0, missing: undefined }[
        count
      ];
      const bundled = getRelicDatabase();
      const { groupKey } = bundled.byUniqueName[relic.uniqueName];
      const { dropLocations: expected, dropLocationTotal: expectedTotal } =
        bundled.groups[groupKey];
      expect(expected?.length).toBeGreaterThan(0);
      expect(expectedTotal).toBeLessThan(rawCount);

      setDownloadedRelics({
        version: "1.1300.0",
        publishedAt: null,
        relics: [{ ...relic, drops: undefined, dropCount }],
      });
      const group = getRelicDatabase().groups[groupKey];
      expect(group.dropLocations).toEqual(dropCount ? expected : undefined);
      expect(group.dropLocationTotal).toBe(dropCount ? expectedTotal : undefined);
      expect(group.dropLocationsOutdated).toBe(count === "different" ? true : undefined);
    },
  );

  it("adds a relic only DE lists, with four refinements, percent chances and resolved rewards", async () => {
    state.relics = Object.fromEntries(deRelic("Axi Z99", "T4VoidProjectionFixtureZ99"));
    const db = await loadDatabase();

    const group = db.groups["Axi Z99"];
    expect(group.dropLocations).toBeUndefined();
    expect(group).toMatchObject({
      key: "Axi Z99",
      name: "Axi Z99",
      tier: "Axi",
      code: "Z99",
      vaulted: false,
      imageUrl: "https://cdn.warframestat.us/img/RelicAxiD.png",
    });
    expect(Object.keys(group.qualities).sort()).toEqual(
      ["exceptional", "flawless", "intact", "radiant"].sort(),
    );

    const chances = {
      intact: [25.33, 11, 2],
      exceptional: [23.33, 13, 4],
      flawless: [20, 17, 6],
      radiant: [16.67, 20, 10],
    };
    for (const [quality, expected] of Object.entries(chances)) {
      const rewards = group.qualities[quality].rewards;
      // Rare first, like the rows @wfcd ships.
      expect(rewards.map((reward) => reward.rarity)).toEqual([
        "Rare",
        "Uncommon",
        "Uncommon",
        "Common",
        "Common",
        "Common",
      ]);
      const [common, uncommon, rare] = expected;
      expect(rewards.map((reward) => reward.chance)).toEqual([
        rare,
        uncommon,
        uncommon,
        common,
        common,
        common,
      ]);
    }

    expect(group.qualities.intact.uniqueName).toBe(`${RELIC_PATH}T4VoidProjectionFixtureZ99Bronze`);
    expect(group.qualities.radiant.uniqueName).toBe(
      `${RELIC_PATH}T4VoidProjectionFixtureZ99Platinum`,
    );
    expect(db.byUniqueName[`${RELIC_PATH}T4VoidProjectionFixtureZ99Silver`]).toEqual({
      groupKey: "Axi Z99",
      quality: "exceptional",
    });
    expect(db.byUniqueName[`${RELIC_PATH}T4VoidProjectionFixtureZ99Gold`]?.quality).toBe(
      "flawless",
    );

    const intact = Object.fromEntries(
      group.qualities.intact.rewards.map((reward) => [reward.uniqueName, reward]),
    );
    const rare = intact["/Lotus/Types/Missing/NotInTheItemDatabase"];
    const uncommon = intact[BLADE];
    const common = intact["/Lotus/Types/Items/MiscItems/FixtureDeForma"];
    expect(uncommon).toMatchObject({
      name: "Fixture De Blade",
      uniqueName: BLADE,
      ducats: 45,
      imageUrl: "https://img.test/blade.png",
      urlName: null,
      wfmId: null,
    });
    expect(common.ducats).toBeNull();
    expect(rare).toMatchObject({
      name: "Not In The Item Database",
      uniqueName: "/Lotus/Types/Missing/NotInTheItemDatabase",
    });
  });

  it("names rewards the item database lacks from their component or path", async () => {
    const recipes = "/Lotus/StoreItems/Types/Recipes/";
    const rewards = [
      {
        rewardName: `${recipes}WarframeRecipes/FixtureFramePrimeHelmetBlueprint`,
        rarity: "COMMON",
      },
      { rewardName: `${recipes}WarframeRecipes/FixtureFramePrimeBlueprint`, rarity: "UNCOMMON" },
      { rewardName: `${recipes}WarframeRecipes/FixtureLensPrimeBlueprint`, rarity: "UNCOMMON" },
      { rewardName: `${recipes}Weapons/FixtureVitricaPrimeBlueprint`, rarity: "RARE" },
      { rewardName: "/Lotus/StoreItems/Types/Missing/", rarity: "RARE" },
    ];
    state.relics = Object.fromEntries(deRelic("Lith Z96", "T1VoidProjectionFixtureZ96", rewards));
    const db = await loadDatabase();

    const byUniqueName = Object.fromEntries(
      db.groups["Lith Z96"].qualities.intact.rewards.map((reward) => [reward.uniqueName, reward]),
    );
    expect(
      byUniqueName[
        `${recipes.replace("/StoreItems", "")}WarframeRecipes/FixtureFramePrimeHelmetBlueprint`
      ],
    ).toMatchObject({
      name: "Fixture Frame Prime Neuroptics Blueprint",
      ducats: null,
    });
    expect(
      byUniqueName["/Lotus/Types/Recipes/WarframeRecipes/FixtureFramePrimeBlueprint"],
    ).toMatchObject({ name: "Fixture Frame Prime Blueprint", ducats: null, imageUrl: null });
    expect(
      byUniqueName["/Lotus/Types/Recipes/WarframeRecipes/FixtureLensPrimeBlueprint"],
    ).toMatchObject({
      name: "Fixture Lens Prime Blueprint",
      ducats: 25,
      imageUrl: "https://img.test/lens.png",
    });
    expect(byUniqueName["/Lotus/Types/Recipes/Weapons/FixtureVitricaPrimeBlueprint"]).toMatchObject(
      { name: "Fixture Vitrica Prime Blueprint", ducats: null },
    );
    expect(byUniqueName["/Lotus/Types/Missing/"].name).toBe("Unknown");
  });

  it("writes a bonus count the way WFCD names it", async () => {
    const forma = "/Lotus/StoreItems/Types/Recipes/Components/FormaBlueprint";
    const rewards = [
      { rewardName: forma, rarity: "COMMON", itemCount: 2 },
      { rewardName: forma, rarity: "UNCOMMON" },
      { rewardName: forma, rarity: "RARE", itemCount: 1 },
      { rewardName: "/Lotus/StoreItems/Types/Missing/CountedPart", rarity: "COMMON", itemCount: 3 },
    ];
    state.relics = Object.fromEntries(deRelic("Lith Z95", "T1VoidProjectionFixtureZ95", rewards));
    const db = await loadDatabase();

    const byRarity = db.groups["Lith Z95"].qualities.intact.rewards;
    expect(byRarity.map((reward) => [reward.rarity, reward.name])).toEqual([
      ["Rare", "Forma Blueprint"],
      ["Uncommon", "Forma Blueprint"],
      ["Common", "2X Forma Blueprint"],
      ["Common", "3X Counted Part"],
    ]);
    expect(byRarity[2].uniqueName).toBe("/Lotus/Types/Recipes/Components/FormaBlueprint");
  });

  it("prices a DE-only relic's reward through the market data a WFCD relic carries", async () => {
    const barrel = "/Lotus/Types/Recipes/Weapons/WeaponParts/AkstilettoPrimeBarrel";
    const baseline = await loadDatabase();
    const wfcdReward = Object.values(baseline.groups)
      .flatMap((group) => Object.values(group.qualities))
      .flatMap((quality) => quality.rewards)
      .find((reward) => reward.uniqueName === barrel);
    expect(wfcdReward?.urlName).toBe("akstiletto_prime_barrel");
    expect(wfcdReward?.wfmId).toBeTruthy();

    const rewards = [
      ...REWARDS,
      { rewardName: `/Lotus/StoreItems${barrel.slice("/Lotus".length)}`, rarity: "COMMON" },
    ];
    state.relics = Object.fromEntries(deRelic("Axi Z94", "T4VoidProjectionFixtureZ94", rewards));
    const db = await loadDatabase();

    const byUniqueName = Object.fromEntries(
      db.groups["Axi Z94"].qualities.radiant.rewards.map((reward) => [reward.uniqueName, reward]),
    );
    expect(byUniqueName[barrel]).toMatchObject({
      urlName: wfcdReward?.urlName,
      wfmId: wfcdReward?.wfmId,
    });
    // No WFCD relic lists these, so nothing maps them to a market listing.
    expect(byUniqueName[BLADE]).toMatchObject({ urlName: null, wfmId: null });
  });

  it.each([
    ["a reward with no name", [...REWARDS.slice(0, 5), { rarity: "COMMON" }]],
    [
      "a reward with an unknown rarity",
      [...REWARDS.slice(0, 5), { ...REWARDS[5], rarity: "LEGENDARY" }],
    ],
    ["a reward with no rarity", [...REWARDS.slice(0, 5), { rewardName: REWARDS[5].rewardName }]],
    ["a reward with a bad count", [...REWARDS.slice(0, 5), { ...REWARDS[5], itemCount: 0 }]],
    ["a null row", [...REWARDS.slice(0, 5), null]],
    ["no rewards", []],
  ])(
    "skips a relic whose list has %s instead of publishing part of it",
    async (_label, rewards) => {
      state.relics = Object.fromEntries(
        deRelic("Neo Z93", "T3VoidProjectionFixtureZ93", rewards as typeof REWARDS),
      );
      const db = await loadDatabase();

      expect(db.groups["Neo Z93"]).toBeUndefined();
      expect(Object.keys(db.byUniqueName).some((key) => key.includes("FixtureZ93"))).toBe(false);
    },
  );

  it("skips only the refinement whose list is malformed", async () => {
    const entries = deRelic("Meso Z92", "T2VoidProjectionFixtureZ92");
    const silver = entries[1][1];
    state.relics = Object.fromEntries([
      entries[0],
      [
        silver.uniqueName,
        { ...silver, relicRewards: [...REWARDS.slice(0, 5), { rarity: "RARE" }] },
      ],
      entries[2],
      entries[3],
    ]);
    const db = await loadDatabase();

    expect(Object.keys(db.groups["Meso Z92"].qualities).sort()).toEqual([
      "flawless",
      "intact",
      "radiant",
    ]);
    expect(db.byUniqueName[silver.uniqueName]).toBeUndefined();
  });

  it("skips entries it cannot parse", async () => {
    state.relics = Object.fromEntries([
      [
        `${RELIC_PATH}T5VoidProjectionFixtureOmniA`,
        {
          uniqueName: `${RELIC_PATH}T5VoidProjectionFixtureOmniA`,
          name: "Requiem Eterna Relic",
          relicRewards: REWARDS,
        },
      ],
      ...deRelic("Forgotten Q1", "T4VoidProjectionFixtureQ1"),
    ]);
    const db = await loadDatabase();

    expect(db.groups["Requiem Eterna"]).toBeUndefined();
    expect(db.groups["Forgotten Q1"]).toBeUndefined();
    expect(Object.keys(db.byUniqueName).some((key) => key.includes("Fixture"))).toBe(false);
  });

  it("keeps the WFCD data when WFCD already ships the relic", async () => {
    const baseline = await loadDatabase();
    const wfcdGroup = baseline.groups["Axi S3"];
    expect(wfcdGroup).toBeDefined();
    const wfcdIntact = wfcdGroup.qualities.intact.uniqueName as string;

    state.relics = Object.fromEntries([
      // Same base name, DE-only uniqueNames.
      ...deRelic("Axi S3", "T4VoidProjectionFixtureAxiS3"),
      // Same uniqueName as a WFCD relic, filed under a fresh code.
      [wfcdIntact, { uniqueName: wfcdIntact, name: "Axi Y98 Relic", relicRewards: REWARDS }],
    ]);
    const db = await loadDatabase();

    expect(db.groups["Axi S3"]).toEqual(wfcdGroup);
    expect(db.groups["Axi Y98"]).toBeUndefined();
    expect(db.byUniqueName[wfcdIntact]).toEqual(baseline.byUniqueName[wfcdIntact]);
    expect(Object.keys(db.byUniqueName)).toHaveLength(Object.keys(baseline.byUniqueName).length);
  });

  it("leaves the database untouched without an overlay and only adds groups with one", async () => {
    const baseline = await loadDatabase();
    expect(baseline.groups["Meso Z98"]).toBeUndefined();

    state.relics = Object.fromEntries(deRelic("Meso Z98", "T2VoidProjectionFixtureZ98"));
    const withOverlay = await loadDatabase();

    const { "Meso Z98": added, ...rest } = withOverlay.groups;
    expect(added.tier).toBe("Meso");
    expect(rest).toEqual(baseline.groups);

    state.relics = null;
    expect(await loadDatabase()).toEqual(baseline);
  });

  it("rebuilds with new overlay data only after invalidateRelicDatabase", async () => {
    vi.resetModules();
    const { getRelicDatabase, invalidateRelicDatabase } =
      await import("../../services/relicService");
    const first = getRelicDatabase();
    expect(first.groups["Neo Z97"]).toBeUndefined();

    state.relics = Object.fromEntries(deRelic("Neo Z97", "T3VoidProjectionFixtureZ97"));
    expect(getRelicDatabase()).toBe(first);
    expect(getRelicDatabase().groups["Neo Z97"]).toBeUndefined();

    invalidateRelicDatabase();
    const rebuilt = getRelicDatabase();
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.groups["Neo Z97"]?.tier).toBe("Neo");
    expect(getRelicDatabase()).toBe(rebuilt);
  });
});
