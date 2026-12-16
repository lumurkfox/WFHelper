import { beforeEach, describe, expect, it, vi } from "vitest";

const source = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("../../services/bundledGameData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/bundledGameData")>()),
  readWfcdItems: () => source.rows,
}));

import * as itemDb from "../../services/itemDatabase";
import { parseInventory } from "../../src/lib/inventory";
import type { ItemDbEntry } from "../../src/types/inventory";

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
const DELTA_VENARI = "/Lotus/Powersuits/Delta/Kavat/DeltaPrimeKavatPowerSuit";
const FOXTROT = "/Lotus/Powersuits/Foxtrot/FoxtrotPrime";
const FOXTROT_BLUEPRINT = `${FRAME_RECIPES}/FoxtrotPrimeBlueprint`;
const FOXTROT_SYSTEMS_BLUEPRINT = `${FRAME_RECIPES}/FoxtrotPrimeSystemsBlueprint`;
const FOXTROT_SYSTEMS_COMPONENT = `${FRAME_RECIPES}/FoxtrotPrimeSystemsComponent`;
const ECHO = "/Lotus/Weapons/Tenno/Rifle/EchoPrime";
const ORIGIN_CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";
// Real bundled sentinel and its default weapon.
const WYRM = "/Lotus/Types/Sentinels/SentinelPowersuits/PrimeWyrmPowerSuit";
const WYRM_WEAPON = "/Lotus/Types/Sentinels/SentinelWeapons/PrimeLaserRifle";

function reward(uniqueName: string, vaulted: boolean, name = uniqueName.split("/").pop() ?? "") {
  return { name, uniqueName, vaulted };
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

function frame(uniqueName: string, name: string, vaulted: boolean, parts: string[] = []) {
  return {
    uniqueName,
    name,
    category: "Warframes",
    type: "Warframe",
    vaulted,
    masterable: true,
    components: parts.map((part) => ({ uniqueName: part, itemCount: 1 })),
  };
}

function rows() {
  return [
    weapon(ALPHA, "Alpha Prime", false, [ALPHA_BLUEPRINT, ALPHA_BARREL]),
    weapon(BRAVO, "Bravo Prime", true, [BRAVO_BLUEPRINT, BRAVO_BARREL]),
    weapon(CHARLIE, "Charlie Prime", true, [CHARLIE_BLUEPRINT, CHARLIE_STOCK]),
    weapon(ECHO, "Echo Prime", false, []),
    frame(DELTA, "Delta Prime", false, [DELTA_BLUEPRINT, DELTA_SYSTEMS_COMPONENT, ORIGIN_CELL]),
    frame(FOXTROT, "Foxtrot Prime", true, [FOXTROT_BLUEPRINT, FOXTROT_SYSTEMS_BLUEPRINT]),
    frame(DELTA_VENARI, "Venari Prime", false),
    { ...frame(WYRM, "Wyrm Prime", true), category: "Sentinels", type: "Sentinel" },
  ];
}

function vaultedOf(uniqueName: string): boolean | undefined {
  return itemDb.lookupItem(uniqueName)?.vaulted;
}

describe("itemDatabase.applyRelicRewardVaulting", () => {
  beforeEach(() => {
    source.rows = rows();
    itemDb.buildDatabase();
  });

  it("starts from the source flags", () => {
    expect(vaultedOf(ALPHA)).toBe(false);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
    expect(vaultedOf(BRAVO)).toBe(true);
    expect(vaultedOf(BRAVO_BARREL)).toBe(true);
  });

  it("vaults a part and its set when every reward is vaulted, despite an unvaulted flag", () => {
    expect(
      itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true), reward(ALPHA_BLUEPRINT, true)]),
    ).toBe(true);
    expect(vaultedOf(ALPHA_BARREL)).toBe(true);
    expect(vaultedOf(ALPHA_BLUEPRINT)).toBe(true);
    expect(vaultedOf(ALPHA)).toBe(true);
  });

  it("unvaults a part and its set when a reward still drops, despite a vaulted flag", () => {
    expect(
      itemDb.applyRelicRewardVaulting([reward(BRAVO_BARREL, false), reward(BRAVO_BLUEPRINT, true)]),
    ).toBe(true);
    expect(vaultedOf(BRAVO_BARREL)).toBe(false);
    expect(vaultedOf(BRAVO_BLUEPRINT)).toBe(true);
    expect(vaultedOf(BRAVO)).toBe(false);
  });

  it("keeps a set unvaulted while any part still drops", () => {
    itemDb.applyRelicRewardVaulting([
      reward(CHARLIE_BLUEPRINT, true),
      reward(CHARLIE_STOCK, false),
    ]);
    expect(vaultedOf(CHARLIE_BLUEPRINT)).toBe(true);
    expect(vaultedOf(CHARLIE_STOCK)).toBe(false);
    expect(vaultedOf(CHARLIE)).toBe(false);
  });

  it("reaches a warframe Component part through its Blueprint reward", () => {
    expect(vaultedOf(DELTA_SYSTEMS_COMPONENT)).toBe(false);
    itemDb.applyRelicRewardVaulting([
      reward(DELTA_BLUEPRINT, true),
      reward(DELTA_SYSTEMS_BLUEPRINT, true),
    ]);
    expect(vaultedOf(DELTA_SYSTEMS_COMPONENT)).toBe(true);
    expect(vaultedOf(DELTA)).toBe(true);
  });

  it("reaches a Blueprint-spelled part through a Component-spelled reward", () => {
    // Foxtrot lists the part as ...SystemsBlueprint; the relic names it ...SystemsComponent.
    expect(vaultedOf(FOXTROT)).toBe(true);
    expect(vaultedOf(FOXTROT_SYSTEMS_BLUEPRINT)).toBe(true);
    expect(vaultedOf(FOXTROT_SYSTEMS_COMPONENT)).toBeUndefined();

    expect(
      itemDb.applyRelicRewardVaulting([
        reward(FOXTROT_BLUEPRINT, true),
        reward(FOXTROT_SYSTEMS_COMPONENT, false),
      ]),
    ).toBe(true);
    // Only the alias carries the dropping reward to the part and, through it, the set.
    expect(vaultedOf(FOXTROT_SYSTEMS_BLUEPRINT)).toBe(false);
    expect(vaultedOf(FOXTROT_BLUEPRINT)).toBe(true);
    expect(vaultedOf(FOXTROT)).toBe(false);

    expect(itemDb.applyRelicRewardVaulting([])).toBe(true);
    expect(vaultedOf(FOXTROT_SYSTEMS_BLUEPRINT)).toBe(true);
    expect(vaultedOf(FOXTROT)).toBe(true);
  });

  it("vaults a part only while every relic carrying it is vaulted", () => {
    itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true), reward(ALPHA_BARREL, false)]);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
  });

  it("ignores rewards that are not Prime parts", () => {
    const cellBefore = vaultedOf(ORIGIN_CELL);
    expect(itemDb.applyRelicRewardVaulting([reward(ORIGIN_CELL, !cellBefore, "Orokin Cell")])).toBe(
      false,
    );
    expect(vaultedOf(ORIGIN_CELL)).toBe(cellBefore);
    expect(vaultedOf(ECHO)).toBe(false);
    expect(vaultedOf(DELTA)).toBe(false);
  });

  it("ignores rewards with no uniqueName", () => {
    expect(
      itemDb.applyRelicRewardVaulting([
        { name: "Alpha Prime Barrel", uniqueName: null, vaulted: true },
      ]),
    ).toBe(false);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
  });

  it("reverts when called again with other rewards or with none", () => {
    itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true), reward(ALPHA_BLUEPRINT, true)]);
    expect(vaultedOf(ALPHA)).toBe(true);

    expect(
      itemDb.applyRelicRewardVaulting([
        reward(BRAVO_BARREL, false),
        reward(BRAVO_BLUEPRINT, false),
      ]),
    ).toBe(true);
    expect(vaultedOf(ALPHA)).toBe(false);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
    expect(vaultedOf(BRAVO)).toBe(false);

    expect(itemDb.applyRelicRewardVaulting([])).toBe(true);
    expect(vaultedOf(ALPHA)).toBe(false);
    expect(vaultedOf(BRAVO)).toBe(true);
    expect(vaultedOf(BRAVO_BARREL)).toBe(true);
  });

  it("reports a change only when vault state moved", () => {
    const rewards = [reward(ALPHA_BARREL, true), reward(ALPHA_BLUEPRINT, true)];
    expect(itemDb.applyRelicRewardVaulting(rewards)).toBe(true);
    expect(itemDb.applyRelicRewardVaulting(rewards)).toBe(false);
    expect(itemDb.applyRelicRewardVaulting([])).toBe(true);
    expect(itemDb.applyRelicRewardVaulting([])).toBe(false);
    // The same state as the flags is no change.
    expect(itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, false)])).toBe(false);
  });

  it("drops stale state after a rebuild", () => {
    itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true), reward(ALPHA_BLUEPRINT, true)]);
    itemDb.buildDatabase();
    expect(vaultedOf(ALPHA)).toBe(false);
    expect(itemDb.applyRelicRewardVaulting([])).toBe(false);
    expect(vaultedOf(ALPHA_BARREL)).toBe(false);
  });

  it("refreshes the renderer lookup", () => {
    expect(itemDb.getRendererLookup()[ALPHA_BARREL]?.vaulted).toBe(false);
    itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true)]);
    expect(itemDb.getRendererLookup()[ALPHA_BARREL]?.vaulted).toBe(true);
  });

  it("gives an inventory row spelled ...Blueprint the bare part's state", () => {
    // The set lists the bare part; the inventory holds it as ...Blueprint.
    const owned = `${ALPHA_BARREL}Blueprint`;
    const parse = () =>
      parseInventory(
        { MiscItems: [{ ItemType: owned, ItemCount: 1 }] },
        itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>,
      ).find((item) => item.internalName === owned);

    expect(itemDb.lookupItem(owned)).toBeNull();
    expect(itemDb.getRendererLookup()[owned]?.name).toBe(
      itemDb.getRendererLookup()[ALPHA_BARREL]?.name,
    );
    expect(parse()?.vaulted).toBe(false);

    itemDb.applyRelicRewardVaulting([reward(ALPHA_BARREL, true)]);
    expect(parse()?.vaulted).toBe(true);

    itemDb.applyRelicRewardVaulting([]);
    expect(parse()?.vaulted).toBe(false);
  });

  it("vaults Venari with her frame, and unvaults her with it", () => {
    expect(vaultedOf(DELTA_VENARI)).toBe(false);
    itemDb.applyRelicRewardVaulting([
      reward(DELTA_BLUEPRINT, true),
      reward(DELTA_SYSTEMS_BLUEPRINT, true),
    ]);
    expect(vaultedOf(DELTA)).toBe(true);
    expect(vaultedOf(DELTA_VENARI)).toBe(true);

    itemDb.applyRelicRewardVaulting([]);
    expect(vaultedOf(DELTA_VENARI)).toBe(false);
  });

  it("lets a sentinel weapon follow its sentinel both ways", () => {
    // The WFCD flag vaults the sentinel at build, and its weapon with it.
    expect(vaultedOf(WYRM)).toBe(true);
    expect(vaultedOf(WYRM_WEAPON)).toBe(true);

    itemDb.applyRelicRewardVaulting([reward(WYRM, false, "Wyrm Prime Blueprint")]);
    expect(vaultedOf(WYRM)).toBe(false);
    expect(vaultedOf(WYRM_WEAPON)).toBe(false);

    itemDb.applyRelicRewardVaulting([]);
    expect(vaultedOf(WYRM)).toBe(true);
    expect(vaultedOf(WYRM_WEAPON)).toBe(true);
  });
});
