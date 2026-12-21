import { describe, expect, it } from "vitest";
import { buildDetailKeys } from "../../../../src/lib/inventory/detailKeys.js";
import { isUnownedRow } from "../../../../src/lib/inventory/modCollection.js";
import { createMissingItemsSelector } from "../../../../src/lib/inventory/unownedItems.js";
import { computeInventoryValueTotals } from "../../../../src/lib/inventory/valueTotals.js";
import {
  buildBaseInventoryItems,
  buildInventoryViewItems,
  shouldHydrateMetrics,
} from "../../../../src/lib/inventoryMarket.js";
import { buildParsedItemFromDb } from "../../../../src/lib/parsedItemFromDb.js";
import type { ParsedItem } from "../../../../src/types/inventory.js";

const options = {
  tab: "equipment",
  itemDb: {},
  enabled: true,
  inventoryLoaded: true,
  hideFounder: false,
} as const;

function gear(name: string, overrides: Partial<ParsedItem> = {}): ParsedItem {
  return {
    ...buildParsedItemFromDb("/Lotus/" + name, { name, category: "Warframes" }, new Map()),
    currentlyOwned: false,
    maxRank: 30,
    ...overrides,
  };
}

describe("missing equipment", () => {
  it("provides detail keys for unowned equipment cards", () => {
    const missing = createMissingItemsSelector()([gear("Ash Prime")], [], options);
    const [card] = buildBaseInventoryItems(missing, "equipment", {}, {}, {});
    expect(card.internalName).toBe("/Lotus/Ash Prime#missing");
    expect(buildDetailKeys(missing).has(card.internalName)).toBe(true);
  });

  it("waits for inventory and only adds rows on Equipment when enabled", () => {
    const select = createMissingItemsSelector();
    const items = [gear("Ash")];
    expect(select(items, [], { ...options, enabled: false })).toEqual([]);
    expect(select(items, [], { ...options, inventoryLoaded: false })).toEqual([]);
    expect(select(undefined, [], options)).toEqual([]);
    for (const tab of ["pets", "mods", "arcanes"] as const) {
      expect(select(items, [], { ...options, tab })).toEqual([]);
    }
  });

  it("excludes owned identities, English and localized names, and unknown ownership", () => {
    const items = [
      gear("Ash", { currentlyOwned: true }),
      buildParsedItemFromDb("/Lotus/Loki", { name: "Loki" }, new Map()),
      gear("Volt"),
      gear("Rhino"),
      gear("Nyx", { displayName: "Localized" }),
      gear("Mag"),
    ];
    const owned = [
      gear("Renamed", { internalName: "/Lotus/Volt" }),
      gear("RHINO"),
      gear("Alias", { displayName: "localized" }),
      gear("Mag", { amount: 0, inventoryGroup: "incomplete_sets" }),
    ];
    expect(createMissingItemsSelector()(items, owned, options).map((row) => row.name)).toEqual([
      "Mag",
    ]);
  });

  it("omits modular parts while keeping regular companions and hound weapons", () => {
    const paths = [
      "SUModularSecondarySet1/Barrel/Part",
      "InfKitGun/Handles/Part",
      "SUModularPrimarySet1/Clip/Part",
      "ModularMelee01/Tip/Strike",
      "ModularMelee01/Handle/Grip",
      "ModularMelee01/Link/Link",
      "OperatorAmplifiers/Set1/Barrel/Prism",
      "OperatorAmplifiers/Set1/Chassis/Scaffold",
      "OperatorAmplifiers/Set1/Grip/Brace",
      "Pets/MoaPets/MoaPetParts/MoaPetHeadLambeo",
      "Pets/ZanukaPets/ZanukaPetParts/ZanukaPetPartHeadA",
      "Hoverboard/HoverboardParts/BoardDeck",
    ];
    const items = [
      ...paths.map((path) => gear(path)),
      gear("Kubrow", { category: "Companions" }),
      gear("Akaten", {
        category: "Companions",
        uniqueName: "/Lotus/Pets/ZanukaPets/ZanukaPetMeleeWeaponPS",
      }),
    ];
    const rows = createMissingItemsSelector()(items, [], options);
    expect(rows.map((row) => row.name)).toEqual(["Kubrow", "Akaten"]);
    expect(rows[0]).toMatchObject({
      inventoryGroup: "equipment",
      category: "companions",
      categoryLabel: "Companion",
    });
  });

  it("caches by catalog, inventory and Founder preference", () => {
    const select = createMissingItemsSelector();
    const items = ["Excalibur Prime", "Skana Prime", "Lato Prime", "Ash"].map((name) => gear(name));
    const owned: ParsedItem[] = [];
    const rows = select(items, owned, options);
    expect(rows).toHaveLength(4);
    expect(select(items, owned, { ...options })).toBe(rows);
    const refreshed = [...items];
    expect(select(refreshed, owned, options)).not.toBe(rows);
    const hidden = { ...options, hideFounder: true };
    expect(select(refreshed, owned, hidden).map((row) => row.name)).toEqual(["Ash"]);
    expect(select(refreshed, [gear("Ash")], hidden)).toEqual([]);
  });

  it("prices sold gear without carrying its rank or counting it in totals", () => {
    const sold = gear("Ash Prime", {
      status: "mastered",
      rank: 30,
      isPrime: true,
      vaulted: true,
      tradable: true,
      imageUrl: "ash.png",
    });
    const rows = createMissingItemsSelector()([sold], [], options);
    const base = buildBaseInventoryItems(rows, "equipment", {}, {}, {});
    expect(base[0]).toMatchObject({
      internalName: "/Lotus/Ash Prime#missing",
      category: "warframes",
      categoryLabel: "Warframe",
      amount: 0,
      rank: 0,
      maxRank: 30,
      favorite: false,
      equipped: false,
      isPrime: true,
      vaulted: true,
      tradable: true,
      imageUrl: "ash.png",
    });
    expect(isUnownedRow(base[0])).toBe(true);
    expect(shouldHydrateMetrics(base[0])).toBe(true);
    const view = buildInventoryViewItems(base, {
      [base[0].internalName]: {
        platinum: 40,
        ducats: null,
        slug: "ash_prime",
        thumb: null,
        icon: null,
        hasPrice: true,
        hasDucats: false,
        hasMeta: false,
      },
    });
    expect(view[0].platinum).toBe(40);
    expect(view[0].marketSlug).toBeTruthy();
    expect(computeInventoryValueTotals(view, "tradable")).toMatchObject({
      counted: 0,
      platinum: 0,
      unpriced: 0,
    });
  });
});

describe("missing arcanes", () => {
  const arcane = { name: "Arcane Grace", category: "Arcanes" };
  const enabled = { ...options, tab: "arcanes", itemDb: { grace: arcane } } as const;

  it("requires loaded inventory and the enabled Arcanes tab, independently of mastery", () => {
    const select = createMissingItemsSelector();
    expect(select(undefined, [], { ...enabled, enabled: false })).toEqual([]);
    expect(select(undefined, [], { ...enabled, inventoryLoaded: false })).toEqual([]);
    for (const tab of ["equipment", "pets", "mods"] as const) {
      expect(select([], [], { ...enabled, tab })).toEqual([]);
    }
    expect(select(undefined, [], enabled)).toHaveLength(1);
  });

  it("matches ranked keys, unique names and names across catalog aliases", () => {
    const itemDb = {
      grace: arcane,
      alias: { ...arcane, category: "Arcane" },
      fury: { ...arcane, name: "Arcane Fury" },
      aegis: { ...arcane, name: "Arcane Aegis" },
      strike: { ...arcane, name: "Arcane Strike" },
    };
    const owned = [
      gear("Renamed", { internalName: "grace#r2m5" }),
      gear("Other", { uniqueName: "fury" }),
      gear(" ARCANE AEGIS "),
      gear("Arcane Strike", { amount: 0 }),
    ];
    const rows = createMissingItemsSelector()(undefined, owned, { ...enabled, itemDb });
    expect(rows.map((row) => row.name)).toEqual(["Arcane Strike"]);
  });

  it("keeps the first same-name entry and carries its missing key and art into the tab", () => {
    const itemDb = {
      wfcd: { ...arcane, imageUrl: "grace.png", tradable: true },
      de: { category: "Arcane", name: " arcane GRACE " },
      overlay: { category: "Arcane", name: "Arcane Fury" },
    };
    const rows = createMissingItemsSelector()(undefined, [], { ...enabled, itemDb });
    expect(rows.map((row) => row.uniqueName)).toEqual(["wfcd", "overlay"]);
    const base = buildBaseInventoryItems(rows, "arcanes", {}, {}, {});
    expect(base).toHaveLength(2);
    expect(base[0]).toMatchObject({
      internalName: "wfcd#missing",
      inventoryGroup: "arcanes",
      category: "arcanes",
      categoryLabel: "Arcane",
      amount: 0,
      imageUrl: "grace.png",
      tradable: true,
      rank: 0,
      maxRank: 5,
    });
    expect(isUnownedRow(base[0])).toBe(true);
  });

  it("keeps the collectible when Listener entries share its name", () => {
    const steadfast = { ...arcane, name: "Arcane Steadfast" };
    const itemDb = {
      "/Lotus/ArcaneSteadfastFirstListener": steadfast,
      "/Lotus/ArcaneSteadfast": steadfast,
      "/Lotus/ArcaneSteadfastSecondListener": steadfast,
    };
    const rows = createMissingItemsSelector()(undefined, [], { ...enabled, itemDb });
    expect(rows.map((row) => row.uniqueName)).toEqual(["/Lotus/ArcaneSteadfast"]);
  });

  it("drops non-collectible, Conclave, test and placeholder entries", () => {
    const itemDb = {
      fallback: { ...arcane, nameIsFallback: true as const },
      component: { ...arcane, isBuildComponent: true },
      "/Lotus/Conclave/Grace": arcane,
      "/Lotus/PvP/Grace": arcane,
      "/Lotus/ArcaneTest": arcane,
      placeholder: { ...arcane, name: "Placeholder" },
      focus: { ...arcane, type: "Focus Way" },
      mod: { ...arcane, category: "Mods" },
      blank: { ...arcane, name: " " },
      "/Lotus/DuplicateStatusOnKnock": { ...arcane, name: "Melee Afflictions" },
    };
    const rows = createMissingItemsSelector()(undefined, [], { ...enabled, itemDb });
    expect(rows.map((row) => row.name)).toEqual(["Melee Afflictions"]);
  });

  it("omits an arcane excluded from the Codex", () => {
    const itemDb = {
      grace: { ...arcane, excludeFromCodex: true as const },
      fury: { ...arcane, name: "Arcane Fury" },
    };
    const rows = createMissingItemsSelector()(undefined, [], { ...enabled, itemDb });
    expect(rows.map((row) => row.uniqueName)).toEqual(["fury"]);
  });

  it("caches by database and inventory identity alone", () => {
    const select = createMissingItemsSelector();
    const owned: ParsedItem[] = [];
    const rows = select(undefined, owned, enabled);
    expect(select([], owned, { ...enabled, hideFounder: true })).toBe(rows);
    expect(select(undefined, owned, { ...enabled, itemDb: {} })).toEqual([]);
    expect(select(undefined, owned, enabled)).toHaveLength(1);
    expect(select(undefined, [gear(arcane.name)], enabled)).toEqual([]);
  });
});

describe("missing items in Everything", () => {
  const peculiarKey = "/Lotus/Upgrades/CosmeticEnhancers/Peculiars/FlowerPowerMod";
  const itemDb = {
    grace: { name: "Arcane Grace", category: "Arcanes" },
    [peculiarKey]: {
      name: "Peculiar Bloom",
      category: "Mod",
      type: "Peculiar Mod",
      tradable: true,
      mod: { rarity: "Common" as const, compat: "WARFRAME", sources: ["other" as const] },
    },
  };
  const items = [gear("Ash")];

  it("includes unowned equipment, arcanes, and mods (including Peculiar mods) when enabled", () => {
    const select = createMissingItemsSelector();
    expect(select(items, [], { ...options, tab: "everything", itemDb, enabled: false })).toEqual(
      [],
    );
    expect(
      select(items, [], { ...options, tab: "everything", itemDb, inventoryLoaded: false }),
    ).toEqual([]);

    const rows = select(items, [], { ...options, tab: "everything", itemDb });
    expect(rows.map((row) => [row.name, row.inventoryGroup])).toEqual([
      ["Ash", "equipment"],
      ["Arcane Grace", "arcanes"],
      ["Peculiar Bloom", "mods"],
    ]);
  });

  it("respects enabledSources when provided", () => {
    const select = createMissingItemsSelector();
    const onlyMods = select(items, [], {
      ...options,
      tab: "everything",
      itemDb,
      enabledSources: new Set(["mods"]),
    });
    expect(onlyMods.map((row) => row.name)).toEqual(["Peculiar Bloom"]);

    const onlyArcanes = select(items, [], {
      ...options,
      tab: "everything",
      itemDb,
      enabledSources: new Set(["arcanes"]),
    });
    expect(onlyArcanes.map((row) => row.name)).toEqual(["Arcane Grace"]);
  });
});
