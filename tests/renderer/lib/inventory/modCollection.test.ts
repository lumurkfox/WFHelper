import { describe, expect, it } from "vitest";

import {
  DEFAULT_MOD_FILTERS,
  buildMissingModItems,
  MOD_SOURCE_LABEL_KEYS,
  countActiveModFilters,
  isUnownedRow,
  matchesModFilters,
  missingModItemsFor,
  modCollectionNeedsInventory,
  modDbKey,
  modFilterOptions,
  modSetLabel,
  modSetProgress,
  modSlotOf,
  ownedCollectionMods,
  parseModFilters,
  type ModCollectionFilters,
} from "../../../../src/lib/inventory/modCollection.js";
import type { ItemDbEntry, ParsedItem } from "../../../../src/types/inventory.js";

const SYNTH_REFLEX = "/Lotus/Upgrades/Mods/Sets/Synth/WarframeSynthReflexMod";
const SYNTH_DECONSTRUCT = "/Lotus/Upgrades/Mods/Sets/Synth/WarframeSynthDeconstructMod";
const SYNTH_FIBER = "/Lotus/Upgrades/Mods/Sets/Synth/WarframeSynthFiberMod";
const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
const PVP_SERRATION = "/Lotus/Upgrades/Mods/PvPMods/Rifle/WeaponDamageAmountMod";
const CORROSIVE = "/Lotus/Upgrades/Mods/Aura/CorrosiveProjectionMod";

const DB: Record<string, ItemDbEntry> = {
  [SYNTH_REFLEX]: {
    name: "Synth Reflex",
    category: "Mods",
    type: "Warframe Mod",
    tradable: true,
    mod: {
      rarity: "Rare",
      set: "Synth",
      rankCap: 3,
      sources: ["bounty", "bounty@Venus", "enemy", "place:Venus"],
    },
  },
  [SYNTH_DECONSTRUCT]: {
    name: "Synth Deconstruct",
    category: "Mods",
    type: "Warframe Mod",
    tradable: true,
    mod: { rarity: "Rare", set: "Synth", rankCap: 5, sources: ["enemy"] },
  },
  [SYNTH_FIBER]: {
    name: "Synth Fiber",
    category: "Mods",
    type: "Warframe Mod",
    tradable: true,
    mod: {
      rarity: "Rare",
      set: "Synth",
      rankCap: 5,
      sources: ["bounty", "bounty@Venus", "place:Venus"],
    },
  },
  [PVP_SERRATION]: {
    name: "Serration",
    category: "Mods",
    type: "Primary Mod",
    tradable: false,
    mod: { rarity: "Common", compat: "Rifle", sources: [] },
  },
  [SERRATION]: {
    name: "Serration",
    category: "Mods",
    type: "Primary Mod",
    tradable: true,
    mod: {
      rarity: "Common",
      compat: "Rifle",
      rankCap: 10,
      sources: ["mission", "mission@Mars", "place:Mars"],
    },
  },
  [CORROSIVE]: {
    name: "Corrosive Projection",
    category: "Mods",
    type: "Warframe Mod",
    tradable: true,
    mod: { rarity: "Rare", compat: "AURA", sources: ["syndicate"] },
  },
  "/Lotus/Upgrades/Focus/Power/PowerNode": { name: "Focus node", category: "Mods" },
  "/Lotus/Weapons/Tenno/Rifle/Braton": { name: "Braton", category: "Primary" },
};

const owned = [{ internalName: `${SYNTH_DECONSTRUCT}#r0m5`, name: "Synth Deconstruct", amount: 1 }];

function filters(patch: Partial<ModCollectionFilters> = {}): ModCollectionFilters {
  return { ...DEFAULT_MOD_FILTERS, ...patch };
}

describe("buildMissingModItems", () => {
  it("lists each unowned collection mod once, with no copies", () => {
    const missing = buildMissingModItems(DB, owned);
    expect(missing.map((item) => item.name).sort()).toEqual([
      "Corrosive Projection",
      "Serration",
      "Synth Fiber",
      "Synth Reflex",
    ]);
    for (const item of missing) {
      expect(item.amount).toBe(0);
      expect(item.inventoryGroup).toBe("mods");
      expect(item.inventoryKey).toBe(`${item.internalName}#missing`);
    }
  });

  it("keeps the tradable copy when two cards share a name", () => {
    const serration = buildMissingModItems(DB, owned).find((item) => item.name === "Serration");
    expect(serration?.internalName).toBe(SERRATION);
    expect(serration?.tradable).toBe(true);
    expect(serration?.maxRank).toBe(10);
  });

  it("counts an owned copy under another uniqueName as owned", () => {
    const missing = buildMissingModItems(DB, [
      ...owned,
      { internalName: `${PVP_SERRATION}#r0m10`, name: "Serration" },
    ]);
    expect(missing.some((item) => item.name === "Serration")).toBe(false);
  });
});

describe("missingModItemsFor", () => {
  it("builds no missing rows until an inventory is loaded", () => {
    expect(missingModItemsFor(DB, [], "all", false)).toEqual([]);
    expect(missingModItemsFor(DB, [], "missing", false)).toEqual([]);
    expect(missingModItemsFor(DB, [], "all", true).length).toBeGreaterThan(0);
  });

  it("builds none while only owned mods are listed", () => {
    expect(missingModItemsFor(DB, owned, "owned", true)).toEqual([]);
  });

  it("matches buildMissingModItems once loaded", () => {
    expect(missingModItemsFor(DB, owned, "missing", true)).toEqual(buildMissingModItems(DB, owned));
  });
});

describe("modCollectionNeedsInventory", () => {
  it("asks for an inventory only when unowned mods would be listed", () => {
    expect(modCollectionNeedsInventory("all", false)).toBe(true);
    expect(modCollectionNeedsInventory("missing", false)).toBe(true);
    expect(modCollectionNeedsInventory("owned", false)).toBe(false);
    expect(modCollectionNeedsInventory("all", true)).toBe(false);
  });
});

describe("isUnownedRow", () => {
  it("is true for the rows built for unowned mods", () => {
    const [row] = buildMissingModItems(DB, owned);
    expect(row.amount).toBe(0);
    // Base inventory items (what the cards render) carry the inventoryKey as internalName.
    expect(isUnownedRow({ internalName: row.inventoryKey ?? "" })).toBe(true);
    expect(isUnownedRow({ internalName: `${SYNTH_REFLEX}#missing` })).toBe(true);
  });

  it("recognizes unowned equipment and arcanes by the same suffix", () => {
    expect(isUnownedRow({ internalName: "/Lotus/Powersuits/Excalibur#missing" })).toBe(true);
    expect(isUnownedRow({ internalName: "/Lotus/Arcanes/Energize#missing" })).toBe(true);
  });

  it("is false for owned mods and for Full Sets incomplete-set rows", () => {
    expect(isUnownedRow({ internalName: `${SYNTH_DECONSTRUCT}#r0m5` })).toBe(false);
    // fullSets.ts rows hold amount 0 too but key by the item itself.
    expect(isUnownedRow({ internalName: "/Lotus/Powersuits/Excalibur/ExcaliburPrime" })).toBe(
      false,
    );
    expect(isUnownedRow({})).toBe(false);
  });
});

describe("matchesModFilters", () => {
  const ownedRow = { internalName: `${SYNTH_DECONSTRUCT}#r0m5`, amount: 1 };
  const missingRow = { internalName: `${SYNTH_REFLEX}#missing`, amount: 0 };

  it("splits owned and missing", () => {
    expect(matchesModFilters(ownedRow, DB, filters())).toBe(true);
    expect(matchesModFilters(missingRow, DB, filters())).toBe(false);
    expect(matchesModFilters(missingRow, DB, filters({ ownership: "all" }))).toBe(true);
    expect(matchesModFilters(ownedRow, DB, filters({ ownership: "missing" }))).toBe(false);
  });

  it("filters by set, rarity, slot, source and planet", () => {
    const all = filters({ ownership: "all" });
    expect(matchesModFilters(missingRow, DB, { ...all, set: "Synth" })).toBe(true);
    expect(matchesModFilters(missingRow, DB, { ...all, set: "Augur" })).toBe(false);
    expect(matchesModFilters(missingRow, DB, { ...all, rarity: "Common" })).toBe(false);
    expect(matchesModFilters(missingRow, DB, { ...all, slot: "warframe" })).toBe(true);
    expect(matchesModFilters(missingRow, DB, { ...all, source: "bounty" })).toBe(true);
    expect(matchesModFilters(ownedRow, DB, { ...all, source: "bounty" })).toBe(false);
    expect(matchesModFilters(missingRow, DB, { ...all, place: "Venus" })).toBe(true);
    expect(matchesModFilters(missingRow, DB, { ...all, place: "Mars" })).toBe(false);
  });

  it("needs one drop to match both the source and the planet", () => {
    const BLOOD_RUSH = "/Lotus/Upgrades/Mods/Melee/WeaponCritChanceBonusMod";
    const db: Record<string, ItemDbEntry> = {
      [BLOOD_RUSH]: {
        name: "Blood Rush",
        category: "Mods",
        type: "Melee Mod",
        mod: {
          sources: [
            "bounty",
            "bounty@Deimos",
            "mission",
            "mission@Lua",
            "place:Deimos",
            "place:Lua",
          ],
        },
      },
    };
    const row = { internalName: `${BLOOD_RUSH}#missing`, amount: 0 };
    const all = filters({ ownership: "all" });
    expect(matchesModFilters(row, db, { ...all, source: "bounty", place: "Lua" })).toBe(false);
    expect(matchesModFilters(row, db, { ...all, source: "mission", place: "Lua" })).toBe(true);
    expect(matchesModFilters(row, db, { ...all, source: "bounty", place: "Deimos" })).toBe(true);
    expect(matchesModFilters(row, db, { ...all, source: "mission", place: "Deimos" })).toBe(false);
    // Either alone keeps the plain tags.
    expect(matchesModFilters(row, db, { ...all, source: "bounty" })).toBe(true);
    expect(matchesModFilters(row, db, { ...all, place: "Lua" })).toBe(true);
  });
});

describe("helpers", () => {
  it("strips the rank and missing suffixes from row keys", () => {
    expect(modDbKey(`${SYNTH_REFLEX}#r3m3`)).toBe(SYNTH_REFLEX);
    expect(modDbKey(`${SYNTH_REFLEX}#missing`)).toBe(SYNTH_REFLEX);
    expect(modDbKey(SYNTH_REFLEX)).toBe(SYNTH_REFLEX);
  });

  it("puts auras in their own slot", () => {
    expect(modSlotOf(DB[CORROSIVE])).toBe("aura");
    expect(modSlotOf(DB[SERRATION])).toBe("primary");
    expect(modSlotOf(undefined)).toBe("other");
  });

  it("offers only the sets and planets the data has", () => {
    expect(modFilterOptions(DB)).toEqual({ sets: ["Synth"], places: ["Mars", "Venus"] });
  });

  it("shows the in-game set names and sorts options by them", () => {
    expect(modSetLabel("Hawk")).toBe("Aero");
    expect(modSetLabel("Ashen")).toBe("Carnis");
    expect(modSetLabel("Boneblade")).toBe("Jugulus");
    expect(modSetLabel("Raptor")).toBe("Motus");
    expect(modSetLabel("Spider")).toBe("Proton");
    expect(modSetLabel("Femur")).toBe("Saxum");
    expect(modSetLabel("Synth")).toBe("Synth");

    const db: Record<string, ItemDbEntry> = {};
    for (const [i, set] of ["Hawk", "Synth", "Spider", "Augur", "Femur"].entries()) {
      db[`/Lotus/Upgrades/Mods/${i}`] = {
        name: set,
        category: "Mods",
        mod: { set, sources: [] },
      };
    }
    // Aero, Augur, Proton, Saxum, Synth
    expect(modFilterOptions(db).sets).toEqual(["Hawk", "Augur", "Spider", "Femur", "Synth"]);
  });

  it("labels every source kind, relics and other included", () => {
    expect(MOD_SOURCE_LABEL_KEYS.relic).toBe("common.relics");
    expect(MOD_SOURCE_LABEL_KEYS.other).toBe("mods.source.other");
    expect(parseModFilters(JSON.stringify({ source: "relic" })).source).toBe("relic");
    expect(parseModFilters(JSON.stringify({ source: "other" })).source).toBe("other");
  });

  it("counts distinct owned cards of a set", () => {
    expect(modSetProgress("Synth", DB, owned)).toEqual({ set: "Synth", owned: 1, total: 3 });
    expect(
      modSetProgress("Synth", DB, [{ internalName: `${SYNTH_REFLEX}#r0m3`, amount: 0 }]).owned,
    ).toBe(0);
  });

  it("counts every narrowing filter but not ownership", () => {
    expect(countActiveModFilters(filters({ ownership: "missing" }))).toBe(0);
    expect(countActiveModFilters(filters({ set: "Synth", place: "Venus" }))).toBe(2);
  });

  it("restores saved filters and drops unknown values", () => {
    expect(parseModFilters(null)).toEqual(DEFAULT_MOD_FILTERS);
    expect(parseModFilters("not json")).toEqual(DEFAULT_MOD_FILTERS);
    expect(
      parseModFilters(
        JSON.stringify({
          ownership: "missing",
          slot: "aura",
          rarity: "Mythic",
          source: "x",
          set: "Synth",
        }),
      ),
    ).toEqual({ ...DEFAULT_MOD_FILTERS, ownership: "missing", slot: "aura", set: "Synth" });
  });
});

describe("modSlotOf by compatName", () => {
  const entry = (type: string, compat: string): Pick<ItemDbEntry, "type" | "mod"> => ({
    type,
    mod: { compat, sources: [] },
  });

  it("follows the compatibility over the WFCD type", () => {
    // Intruder is typed "Warframe Mod" but fits the Parazon.
    expect(modSlotOf(entry("Warframe Mod", "Parazon"))).toBe("parazon");
    // Parry is typed "Warframe Mod" but fits melee weapons.
    expect(modSlotOf(entry("Warframe Mod", "Melee"))).toBe("melee");
    // Motus Setup is typed "Primary Mod" but fits shotguns.
    expect(modSlotOf(entry("Primary Mod", "Shotgun"))).toBe("shotgun");
    expect(modSlotOf(entry("Warframe Mod", "AURA"))).toBe("aura");
    expect(modSlotOf(entry("Peculiar Mod", "WARFRAME"))).toBe("warframe");
    expect(modSlotOf(entry("Companion Mod", "Sentinel"))).toBe("companion");
    expect(modSlotOf(entry("Secondary Mod", "Pistol"))).toBe("secondary");
  });

  it("leaves a compat naming one frame or weapon to the card type", () => {
    expect(modSlotOf(entry("Warframe Mod", "Frost"))).toBe("warframe");
    expect(modSlotOf(entry("Primary Mod", "Soma Prime"))).toBe("primary");
    expect(modSlotOf(entry("Melee Mod", "Skana"))).toBe("melee");
    expect(modSlotOf(entry("Tektolyst Artifact Mod", "ANY"))).toBe("other");
  });

  it("files stances by their type, not the weapon class", () => {
    expect(modSlotOf(entry("Stance Mod", "Daggers"))).toBe("stance");
    expect(modSlotOf(entry("Posture Mod", "Claws"))).toBe("stance");
    expect(modSlotOf(entry("Stance Mod", "Melee"))).toBe("stance");
  });
});

describe("ownedCollectionMods", () => {
  const PECULIAR = "/Lotus/Upgrades/CosmeticEnhancers/Peculiars/FlowerPowerMod";
  const db: Record<string, ItemDbEntry> = {
    ...DB,
    [PECULIAR]: {
      name: "Peculiar Bloom",
      category: "Mod",
      type: "Peculiar Mod",
      tradable: true,
      mod: { rarity: "Common", compat: "WARFRAME", sources: ["other"] },
    },
  };
  const row = (internalName: string, name: string, inventoryGroup: string): ParsedItem =>
    ({ internalName, name, inventoryGroup, amount: 1 }) as ParsedItem;
  const items = [
    row(PECULIAR, "Peculiar Bloom", "arcanes"),
    row(`${SYNTH_DECONSTRUCT}#r0m5`, "Synth Deconstruct", "mods"),
    row("/Lotus/Weapons/Tenno/Rifle/Braton", "Braton", "primary"),
    row("/Lotus/Upgrades/Focus/Power/PowerNode", "Focus node", "mods"),
  ];

  it("takes every owned collection mod whatever group the inventory files it under", () => {
    expect(ownedCollectionMods(items, db).map((item) => item.name)).toEqual([
      "Peculiar Bloom",
      "Synth Deconstruct",
    ]);
  });

  it("keeps an owned arcane-grouped Peculiar mod from reading as missing", () => {
    const missing = (list: ReadonlyArray<ParsedItem>) =>
      buildMissingModItems(db, list).map((item) => item.name);
    expect(missing(items.filter((item) => item.inventoryGroup === "mods"))).toContain(
      "Peculiar Bloom",
    );
    expect(missing(ownedCollectionMods(items, db))).not.toContain("Peculiar Bloom");
  });
});

describe("a standard card that shares its name with a Beginner row", () => {
  const BEGINNER = "/Lotus/Upgrades/Mods/Warframe/Beginner/AvatarSlideBoostModBeginner";
  const STANDARD = "/Lotus/Upgrades/Mods/Warframe/AvatarSlideBoostMod";
  const mod = { rarity: "Uncommon", compat: "WARFRAME", sources: ["enemy"] };
  const db: Record<string, ItemDbEntry> = {
    [BEGINNER]: { name: "Maglev", category: "Mod", type: "Warframe Mod", mod },
    [STANDARD]: { name: "Maglev", category: "Mod", type: "Warframe Mod", tradable: true, mod },
  };
  const ownedStandard = [{ internalName: `${STANDARD}#r0m3`, name: "Maglev", amount: 1 }];

  it("lists the owned standard card under its rarity and adds no missing Maglev", () => {
    expect(
      matchesModFilters(ownedStandard[0], db, { ...DEFAULT_MOD_FILTERS, rarity: "Uncommon" }),
    ).toBe(true);
    expect(buildMissingModItems(db, ownedStandard)).toEqual([]);
  });
});
