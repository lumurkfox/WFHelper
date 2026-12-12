import { beforeEach, describe, expect, it, vi } from "vitest";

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
    name ? { uniqueName: `/Fixture/${name}`, item: {} } : null,
  toIconMirrorUrl: (url: string) => url,
}));

const SUFFIXES = ["Bronze", "Silver", "Gold", "Platinum"] as const;
const REWARDS = [
  { rewardName: "/Lotus/StoreItems/Types/Items/MiscItems/FixtureDeForma", rarity: "COMMON" },
  {
    rewardName: "/Lotus/StoreItems/Types/Recipes/Weapons/WeaponParts/FixtureDeBlade",
    rarity: "UNCOMMON",
  },
  { rewardName: "/Lotus/StoreItems/Types/Missing/NotInTheItemDatabase", rarity: "RARE" },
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

  it("adds a relic only DE lists, with four refinements, percent chances and resolved rewards", async () => {
    state.relics = Object.fromEntries(deRelic("Axi Z99", "T4VoidProjectionFixtureZ99"));
    const db = await loadDatabase();

    const group = db.groups["Axi Z99"];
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
      expect(rewards.map((reward) => reward.rarity)).toEqual(["Rare", "Uncommon", "Common"]);
      expect(rewards.map((reward) => reward.chance)).toEqual([...expected].reverse());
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

    const [rare, uncommon, common] = group.qualities.intact.rewards;
    expect(uncommon).toMatchObject({
      name: "Fixture De Blade",
      uniqueName: BLADE,
      ducats: 45,
      imageUrl: "https://img.test/blade.png",
      urlName: null,
      wfmId: null,
    });
    expect(common.uniqueName).toBe("/Lotus/Types/Items/MiscItems/FixtureDeForma");
    expect(common.ducats).toBeNull();
    expect(rare).toMatchObject({
      name: "Unknown",
      uniqueName: "/Lotus/Types/Missing/NotInTheItemDatabase",
    });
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
