import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  RENDERER_DROP_LIMIT,
  classifyDropLocation,
  isOwnDrop,
  pairedSourceTag,
  PLACE_TAG_PREFIX,
} from "../../config/shared/modInfo";
import { readWfcdItems } from "../../services/bundledGameData";
import { setGameLocale } from "../../services/gameLocale";
import * as itemDb from "../../services/itemDatabase";
import { getRelicDatabase } from "../../services/relicService";
import {
  DEFAULT_MOD_FILTERS,
  buildMissingModItems,
  matchesModFilters,
  modFilterOptions,
  modSlotOf,
} from "../../src/lib/inventory/modCollection.js";
import { relicNameFromLabel } from "../../src/lib/relic/relicInventory.js";
import { withRelicDbSources } from "../../src/lib/relic/relicDropSources.js";
import type { DropInfo, ItemDbEntry } from "../../src/types/inventory.js";
import type { RelicDatabase } from "../../src/types/relics.js";

const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
const MAGLEV = "/Lotus/Upgrades/Mods/Warframe/AvatarSlideBoostMod";
const MAGLEV_BEGINNER = "/Lotus/Upgrades/Mods/Warframe/Beginner/AvatarSlideBoostModBeginner";

beforeAll(() => {
  setGameLocale("en");
  itemDb.buildDatabase();
});

afterAll(() => {
  setGameLocale("en");
});

describe("renderer item lookup", () => {
  it("hands every window the same projection until something changes", () => {
    expect(itemDb.getRendererLookup()).toBe(itemDb.getRendererLookup());
  });

  it("is rebuilt for a game language change and again on the way back", () => {
    const english = itemDb.getRendererLookup();
    setGameLocale("de");
    const german = itemDb.getRendererLookup();
    expect(german).not.toBe(english);
    expect(german[SERRATION].displayName).toBe("Einkerbung");

    setGameLocale("en");
    const back = itemDb.getRendererLookup();
    expect(back).not.toBe(german);
    expect(back[SERRATION].displayName).toBeUndefined();
  });

  it("is rebuilt with the database", () => {
    const before = itemDb.getRendererLookup();
    itemDb.buildDatabase();
    const after = itemDb.getRendererLookup();
    expect(after).not.toBe(before);
    expect(Object.keys(after)).toEqual(Object.keys(before));
  });

  // The component panel lists every source behind "View all N sources".
  it("keeps every drop row of a component", () => {
    const components = Object.values(itemDb.getRendererLookup()).flatMap((e) => e.components);
    expect(components.some((c) => c.drops.length > 20)).toBe(true);
  });

  it("carries collection facts on mods only", () => {
    const lookup = itemDb.getRendererLookup();
    const synth = lookup["/Lotus/Upgrades/Mods/Sets/Synth/WarframeSynthReflexMod"]?.mod;
    expect(synth?.set).toBe("Synth");
    expect(synth?.rarity).toBe("Rare");
    expect(synth?.sources).toContain("enemy");
    expect(lookup[SERRATION]?.mod?.compat).toBe("Rifle");
    expect(lookup["/Lotus/Weapons/Tenno/Pistol/HeavyPistol"]?.mod).toBeUndefined();
  });

  it("projects Codex exclusion only for flagged entries", () => {
    const lookup = itemDb.getRendererLookup();
    expect(
      lookup["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceAbility1Listener"]
        ?.excludeFromCodex,
    ).toBe(true);
    expect(
      lookup["/Lotus/Upgrades/CosmeticEnhancers/Offensive/AbilityStrengthForMaxHealth"]
        ?.excludeFromCodex,
    ).toBeUndefined();
  });

  // Tags come from every own drop, so each one must be backed by a drop the renderer gets.
  it("backs every mod source tag with an own drop in the renderer lookup", () => {
    const lookup = itemDb.getRendererLookup();
    const all = itemDb.getAllItems();
    const wfcdNames = new Map(readWfcdItems(["Mods"]).map((row) => [row.uniqueName, row.name]));
    let checked = 0;
    let newTotal = 0;
    let oldTotal = 0;
    const problems: string[] = [];
    for (const [key, entry] of Object.entries(lookup)) {
      if (!entry.mod) continue;
      checked += 1;
      const rowName = wfcdNames.get(key) ?? entry.name;
      const raw = all[key]?.drops ?? [];
      newTotal += JSON.stringify(entry.drops).length;
      oldTotal += JSON.stringify(raw.slice(0, RENDERER_DROP_LIMIT)).length;
      const carried = new Set<string>();
      for (const drop of entry.drops) {
        if (!isOwnDrop(rowName, drop.type)) problems.push(`${key}: foreign drop ${drop.type}`);
        const { kind, place } = classifyDropLocation(drop.location);
        carried.add(kind);
        if (place) {
          carried.add(`${PLACE_TAG_PREFIX}${place}`);
          carried.add(pairedSourceTag(kind, place));
        }
      }
      for (const tag of entry.mod.sources) {
        if (!carried.has(tag)) problems.push(`${key}: no drop carries ${tag}`);
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(problems.slice(0, 10)).toEqual([]);
    // Coverage may exceed the old twenty-drop slice, but only slightly (+0.4% when written).
    expect(newTotal).toBeLessThanOrEqual(oldTotal * 1.1);
  });

  it("tags and lists the sources the first twenty raw drops hid", () => {
    const lookup = itemDb.getRendererLookup();
    const stretch = lookup["/Lotus/Upgrades/Mods/Warframe/AvatarAbilityRangeMod"];
    expect(stretch.mod?.sources).toContain("mission@Ceres");
    expect(stretch.drops.some((d) => d.location.startsWith("Ceres/"))).toBe(true);

    const guardian = lookup["/Lotus/Types/Sentinels/SentinelPrecepts/Guardian"];
    expect(guardian.drops.length).toBeGreaterThan(0);
    expect(guardian.drops.every((d) => isOwnDrop("Guardian", d.type))).toBe(true);

    const link = lookup["/Lotus/Powersuits/Trinity/LinkAugmentCard"];
    expect(link.mod?.sources.length).toBeGreaterThan(0);
    expect(link.drops).toHaveLength(2);
  });

  // WFCD lists Maglev and Quick Thinking only as Beginner rows.
  it("gives the standard Maglev the collection facts of its Beginner row", () => {
    const lookup = itemDb.getRendererLookup();
    const standard = lookup[MAGLEV];
    const beginner = lookup[MAGLEV_BEGINNER];
    expect(beginner?.mod?.rarity).toBe("Uncommon");
    expect(standard?.mod).toEqual(beginner?.mod);
    expect(standard?.drops.length).toBeGreaterThan(0);
    expect(
      lookup["/Lotus/Upgrades/Mods/Warframe/AvatarPowerToHealthOnDeathMod"]?.mod,
    ).toBeDefined();
  });

  it("counts an owned standard Maglev under its rarity and adds no missing Maglev", () => {
    const db = itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>;
    const ownedStandard = [{ internalName: `${MAGLEV}#r0m3`, name: "Maglev", amount: 1 }];
    expect(
      matchesModFilters(ownedStandard[0], db, { ...DEFAULT_MOD_FILTERS, rarity: "Uncommon" }),
    ).toBe(true);
    expect(buildMissingModItems(db, ownedStandard).some((row) => row.name === "Maglev")).toBe(
      false,
    );
  });

  it("files the Intruder, Parry and Motus Setup cards by what they fit", () => {
    const db = itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>;
    const slotOf = (name: string) =>
      Object.values(db)
        .filter((entry) => entry.name === name && entry.mod)
        .map((entry) => modSlotOf(entry));
    expect(new Set(slotOf("Intruder"))).toEqual(new Set(["parazon"]));
    expect(new Set(slotOf("Parry"))).toEqual(new Set(["melee"]));
    expect(new Set(slotOf("Motus Setup"))).toEqual(new Set(["shotgun"]));
  });

  it("gives Höllvania bounty cards a place", () => {
    const db = itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>;
    const antiV = Object.values(db).find((entry) => entry.name === "Anti-V" && entry.mod);
    expect(antiV?.mod?.sources).toContain("bounty@Höllvania");
    expect(modFilterOptions(db).places).toContain("Höllvania");
  });

  it("flags only the weapons the item data tags as Incarnon", () => {
    const lookup = itemDb.getRendererLookup();
    expect(
      lookup["/Lotus/Weapons/Tenno/Zariman/Pistols/HeavyPistol/ZarimanHeavyPistol"]?.incarnon,
    ).toBe(true);
    expect(lookup["/Lotus/Weapons/Thanotech/EntFistIncarnon/EntFistIncarnon"]?.incarnon).toBe(true);
    expect(lookup["/Lotus/Weapons/Tenno/Pistol/HeavyPistol"]?.incarnon).toBeUndefined();
  });
});

describe("relic drop sources against the bundled relic database", () => {
  const isRelicRow = (drop: DropInfo): boolean => /\bRelic\b/.test(drop.location);

  // Every list resolveDrops can hand the merge: each entry's and each component's own.
  function dropLists(lookup: Record<string, ItemDbEntry>) {
    return Object.entries(lookup).flatMap(([uniqueName, entry]) => [
      { drops: entry.drops ?? [], uniqueName },
      ...(entry.components ?? []).flatMap((component) =>
        component.uniqueName
          ? [{ drops: component.drops ?? [], uniqueName: component.uniqueName }]
          : [],
      ),
    ]);
  }

  it("leaves every item and component list exactly as the item data has it", () => {
    const lookup = itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>;
    const relics = getRelicDatabase() as unknown as RelicDatabase;
    const lists = dropLists(lookup);
    const changed = lists.filter(
      ({ drops, uniqueName }) => withRelicDbSources(drops, uniqueName, lookup, relics) !== drops,
    );

    // 24812 lists, 640 of them with relic rows, in @wfcd/items 1.1276.6.
    expect(lists.filter(({ drops }) => drops.some(isRelicRow)).length).toBeGreaterThan(500);
    expect(changed.map(({ uniqueName }) => uniqueName)).toEqual([]);
  });

  it("adds a relic only a newer set lists, in the rows the item data gives its twin", () => {
    const lookup = itemDb.getRendererLookup() as unknown as Record<string, ItemDbEntry>;
    const relics = getRelicDatabase() as unknown as RelicDatabase;
    const part = dropLists(lookup).find(
      ({ drops, uniqueName }) => lookup[uniqueName] && drops.some(isRelicRow),
    );
    const drops = part?.drops ?? [];
    const twinName = relicNameFromLabel(drops.find(isRelicRow)?.location ?? "");
    const twin = relics.groups[twinName];
    expect(twin).toBeDefined();
    const newer: RelicDatabase = {
      groups: {
        ...relics.groups,
        "Axi Z99": { ...twin, key: "Axi Z99", name: "Axi Z99", code: "Z99" },
      },
      byUniqueName: relics.byUniqueName,
    };

    const merged = withRelicDbSources(drops, part?.uniqueName ?? "", lookup, newer);
    const renamed = drops
      .filter((drop) => relicNameFromLabel(drop.location) === twinName)
      .map((drop) => ({ ...drop, location: drop.location.replace(twinName, "Axi Z99") }));
    const byLocation = (a: DropInfo, b: DropInfo) => a.location.localeCompare(b.location);

    expect(renamed.length).toBeGreaterThan(0);
    expect(merged.filter((drop) => drop.location.startsWith("Axi Z99 ")).sort(byLocation)).toEqual(
      renamed.sort(byLocation),
    );
    expect(merged.filter((drop) => !drop.location.startsWith("Axi Z99 "))).toEqual(drops);
  });
});
