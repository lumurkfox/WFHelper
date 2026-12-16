import { beforeAll, describe, expect, it, vi } from "vitest";

// A mutable source: each test group installs its own rows before building the database.
const source = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("../../services/bundledGameData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/bundledGameData")>()),
  readWfcdItems: () => source.rows,
}));

import * as itemDb from "../../services/itemDatabase";

const WEAPON_PARTS = "/Lotus/Types/Recipes/Weapons/WeaponParts";
const FRAME_RECIPES = "/Lotus/Types/Recipes/WarframeRecipes";

const ALPHA = "/Lotus/Weapons/Tenno/Rifle/AlphaPrime";
const ALPHA_BLUEPRINT = "/Lotus/Types/Recipes/Weapons/AlphaPrimeBlueprint";
const ALPHA_BARREL = `${WEAPON_PARTS}/AlphaPrimeBarrel`;
const BRAVO = "/Lotus/Weapons/Tenno/Rifle/BravoPrime";
const BRAVO_BLUEPRINT = "/Lotus/Types/Recipes/Weapons/BravoPrimeBlueprint";
const BRAVO_BARREL = `${WEAPON_PARTS}/BravoPrimeBarrel`;
const CHARLIE = "/Lotus/Weapons/Tenno/Rifle/CharliePrime";
const CHARLIE_BLUEPRINT = "/Lotus/Types/Recipes/Weapons/CharliePrimeBlueprint";
const CHARLIE_STOCK = `${WEAPON_PARTS}/CharliePrimeStock`;
const DELTA = "/Lotus/Powersuits/Delta/DeltaPrime";
const DELTA_BLUEPRINT = `${FRAME_RECIPES}/DeltaPrimeBlueprint`;
const DELTA_SYSTEMS_COMPONENT = `${FRAME_RECIPES}/DeltaPrimeSystemsComponent`;
const DELTA_SYSTEMS_BLUEPRINT = `${FRAME_RECIPES}/DeltaPrimeSystemsBlueprint`;
const ECHO = "/Lotus/Weapons/Tenno/Rifle/EchoPrime";
const ORIGIN_CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";

function relic(name: string, vaulted: boolean, rewardUniqueNames: string[], drops: boolean) {
  return {
    uniqueName: `/Lotus/Types/Game/Projections/Test${name.replace(/ /g, "")}`,
    name,
    category: "Relics",
    vaulted,
    ...(drops ? { drops: [{ location: "Void/Hepit", chance: 0.1, rarity: "Common" }] } : {}),
    rewards: rewardUniqueNames.map((uniqueName) => ({
      chance: 11,
      rarity: "Uncommon",
      item: { uniqueName, name: uniqueName.split("/").pop() },
    })),
  };
}

function weapon(uniqueName: string, name: string, vaulted: boolean, parts: string[]) {
  return {
    uniqueName,
    name,
    category: "Primary",
    type: "Rifle",
    vaulted,
    masterable: true,
    components: [...parts, ORIGIN_CELL].map((part) => ({ uniqueName: part, itemCount: 1 })),
  };
}

function rows(withDropData: boolean) {
  return [
    // Dropping relics: flagged vaulted or not, only the drop list counts.
    relic("Lith D1 Intact", true, [BRAVO_BARREL, BRAVO_BLUEPRINT, CHARLIE_STOCK], withDropData),
    relic("Meso D2 Intact", true, [DELTA_BLUEPRINT, DELTA_SYSTEMS_BLUEPRINT], withDropData),
    // Relics with no drops, flagged unvaulted: they still read vaulted.
    relic("Lith A1 Intact", false, [ALPHA_BARREL, ALPHA_BLUEPRINT], false),
    relic("Lith C1 Intact", false, [CHARLIE_BLUEPRINT], false),
    // Requiem and Vanguard style rewards are shared resources, never parts.
    relic("Neo R1 Intact", false, [ORIGIN_CELL], false),
    weapon(ALPHA, "Alpha Prime", false, [ALPHA_BLUEPRINT, ALPHA_BARREL]),
    weapon(BRAVO, "Bravo Prime", true, [BRAVO_BLUEPRINT, BRAVO_BARREL]),
    weapon(CHARLIE, "Charlie Prime", true, [CHARLIE_BLUEPRINT, CHARLIE_STOCK]),
    weapon(ECHO, "Echo Prime", false, []),
    {
      uniqueName: DELTA,
      name: "Delta Prime",
      category: "Warframes",
      type: "Warframe",
      vaulted: true,
      masterable: true,
      components: [DELTA_BLUEPRINT, DELTA_SYSTEMS_COMPONENT, ORIGIN_CELL].map((uniqueName) => ({
        uniqueName,
        itemCount: 1,
      })),
    },
  ];
}

function vaultedOf(uniqueName: string): boolean | undefined {
  return itemDb.lookupItem(uniqueName)?.vaulted;
}

describe("itemDatabase part vaulting from relic drops", () => {
  beforeAll(() => {
    source.rows = rows(true);
    itemDb.buildDatabase();
  });

  it("vaults a set whose parts drop from no relic, despite an unvaulted flag", () => {
    expect(vaultedOf(ALPHA)).toBe(true);
    expect(vaultedOf(ALPHA_BARREL)).toBe(true);
    expect(vaultedOf(ALPHA_BLUEPRINT)).toBe(true);
  });

  it("unvaults a set whose parts still drop, despite a vaulted flag", () => {
    expect(vaultedOf(BRAVO)).toBe(false);
    expect(vaultedOf(BRAVO_BARREL)).toBe(false);
    expect(vaultedOf(BRAVO_BLUEPRINT)).toBe(false);
  });

  it("reads each part per its relics and the set unvaulted while any part drops", () => {
    expect(vaultedOf(CHARLIE_BLUEPRINT)).toBe(true);
    expect(vaultedOf(CHARLIE_STOCK)).toBe(false);
    expect(vaultedOf(CHARLIE)).toBe(false);
  });

  it("follows the relic for a warframe part listed as a Component", () => {
    expect(vaultedOf(DELTA_SYSTEMS_COMPONENT)).toBe(false);
    expect(vaultedOf(DELTA)).toBe(false);
  });

  it("ignores shared resources that relics reward", () => {
    // Orokin Cell is rewarded by a non-dropping relic and is the only relic reward Echo lists.
    expect(vaultedOf(ECHO)).toBe(false);
  });

  it("carries the corrected state into the renderer lookup", () => {
    const lookup = itemDb.getRendererLookup();
    expect(lookup[ALPHA_BARREL]?.vaulted).toBe(true);
    expect(lookup[BRAVO_BARREL]?.vaulted).toBe(false);
  });
});

describe("itemDatabase part vaulting without refinement drop data", () => {
  beforeAll(() => {
    source.rows = rows(false);
    itemDb.buildDatabase();
  });

  it("keeps the WFCD flags", () => {
    expect(vaultedOf(ALPHA)).toBe(false);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
    expect(vaultedOf(BRAVO)).toBe(true);
    expect(vaultedOf(BRAVO_BARREL)).toBe(true);
    expect(vaultedOf(DELTA)).toBe(true);
    expect(vaultedOf(DELTA_SYSTEMS_COMPONENT)).toBe(true);
  });
});
