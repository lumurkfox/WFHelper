import { describe, expect, it } from "vitest";
import {
  formatPerThousand,
  isOfferingLocked,
  offeringMarketItems,
  offeringValues,
  offeringKey,
  cachedRankZeroPrice,
  platPerThousandStanding,
  sortOfferingsByValue,
  type OfferingValue,
} from "../../../../src/lib/syndicates/offeringValue.js";

interface Row {
  name: string;
  value?: OfferingValue;
}

const priced = (plat: number, standing: number): OfferingValue => ({
  plat,
  perThousand: platPerThousandStanding(plat, standing) ?? null,
  loading: false,
});
const unpriced: OfferingValue = { plat: null, perThousand: null, loading: false };
const loading: OfferingValue = { plat: null, perThousand: null, loading: true };

const rows: Row[] = [
  { name: "cheap", value: priced(10, 1000) },
  { name: "none" },
  { name: "dear", value: priced(100, 50000) },
  { name: "loading", value: loading },
  { name: "dense", value: priced(40, 2000) },
  { name: "free", value: priced(60, 0) },
  { name: "dash", value: unpriced },
];
const names = (list: Row[]) => list.map((row) => row.name);
const valueOf = (row: Row) => row.value;

describe("platPerThousandStanding", () => {
  it("scales platinum to a thousand standing", () => {
    expect(platPerThousandStanding(25, 2000)).toBe(12.5);
    expect(platPerThousandStanding(100, 50000)).toBe(2);
  });

  it("is undefined, not Infinity, without a standing cost", () => {
    expect(platPerThousandStanding(60, 0)).toBeUndefined();
    expect(platPerThousandStanding(60, null)).toBeUndefined();
    expect(platPerThousandStanding(60, -5)).toBeUndefined();
  });

  it("is undefined without a price", () => {
    expect(platPerThousandStanding(null, 1000)).toBeUndefined();
    expect(platPerThousandStanding(undefined, 1000)).toBeUndefined();
    expect(platPerThousandStanding(Number.NaN, 1000)).toBeUndefined();
  });
});

describe("sortOfferingsByValue", () => {
  it("leaves the incoming order for the rank sort", () => {
    const sorted = sortOfferingsByValue(rows, "rank", valueOf);
    expect(names(sorted)).toEqual(names(rows));
    expect(sorted).not.toBe(rows);
  });

  it("orders by platinum, high to low, with unpriced items last in their own order", () => {
    expect(names(sortOfferingsByValue(rows, "plat", valueOf))).toEqual([
      "dear",
      "free",
      "dense",
      "cheap",
      "none",
      "loading",
      "dash",
    ]);
  });

  it("orders by platinum per standing, with a zero cost counted as unpriced", () => {
    expect(names(sortOfferingsByValue(rows, "platPerStanding", valueOf))).toEqual([
      "dense",
      "cheap",
      "dear",
      "none",
      "loading",
      "free",
      "dash",
    ]);
  });

  it("keeps the incoming order between equal values", () => {
    const ties: Row[] = [
      { name: "a", value: priced(50, 1000) },
      { name: "b", value: priced(50, 1000) },
      { name: "c", value: priced(80, 1000) },
      { name: "d", value: priced(50, 1000) },
    ];
    expect(names(sortOfferingsByValue(ties, "plat", valueOf))).toEqual(["c", "a", "b", "d"]);
    expect(names(sortOfferingsByValue(ties, "platPerStanding", valueOf))).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("does not change its input", () => {
    const before = names(rows);
    sortOfferingsByValue(rows, "plat", valueOf);
    expect(names(rows)).toEqual(before);
  });

  it("sorts a price of zero ahead of the unpriced", () => {
    const list: Row[] = [{ name: "none" }, { name: "zero", value: priced(0, 100) }];
    expect(names(sortOfferingsByValue(list, "plat", valueOf))).toEqual(["zero", "none"]);
  });
});

describe("sortOfferingsByValue ties and the unpriced tail", () => {
  interface Ranked extends Row {
    rank: number | null;
  }
  const rankOf = (row: Ranked) => row.rank;
  const list: Ranked[] = [
    { name: "none-r3", rank: 3 },
    { name: "tie-r2", rank: 2, value: priced(50, 1000) },
    { name: "none-r0", rank: 0 },
    { name: "tie-r1", rank: 1, value: priced(50, 1000) },
    { name: "dash-r5", rank: 5, value: unpriced },
    { name: "none-free", rank: null },
    { name: "top", rank: 4, value: priced(90, 1000) },
    { name: "loading-r3", rank: 3, value: loading },
    { name: "none-r3-late", rank: 3 },
  ];

  it("orders the unpriced tail by required rank, no rank first, then incoming order", () => {
    expect(names(sortOfferingsByValue(list, "plat", valueOf, rankOf))).toEqual([
      "top",
      "tie-r1",
      "tie-r2",
      "none-free",
      "none-r0",
      "none-r3",
      "loading-r3",
      "none-r3-late",
      "dash-r5",
    ]);
  });

  it("orders equal values by required rank before incoming order", () => {
    expect(
      names(sortOfferingsByValue(list, "platPerStanding", valueOf, rankOf)).slice(0, 3),
    ).toEqual(["top", "tie-r1", "tie-r2"]);
  });

  it("falls back to the incoming order when no rank is given", () => {
    expect(names(sortOfferingsByValue(list, "plat", valueOf)).slice(3)).toEqual([
      "none-r3",
      "none-r0",
      "dash-r5",
      "none-free",
      "loading-r3",
      "none-r3-late",
    ]);
  });
});

describe("offeringKey", () => {
  it("drops the store wrapper", () => {
    expect(offeringKey({ itemType: "", storeItem: "/Lotus/StoreItems/Types/Thing" })).toBe(
      "/Lotus/Types/Thing",
    );
    expect(offeringKey({ itemType: "/Lotus/Types/Other", storeItem: "/Lotus/StoreItems/X" })).toBe(
      "/Lotus/Types/Other",
    );
  });
});

describe("formatPerThousand", () => {
  it("shows one decimal", () => {
    expect(formatPerThousand(12.5, "en")).toBe("12.5");
    expect(formatPerThousand(2, "en")).toBe("2.0");
    expect(formatPerThousand(1234.56, "en")).toBe("1,234.6");
  });
});

describe("isOfferingLocked", () => {
  it("locks ranks above the player's", () => {
    expect(isOfferingLocked(3, true, 2)).toBe(true);
    expect(isOfferingLocked(2, true, 2)).toBe(false);
    expect(isOfferingLocked(0, true, 2)).toBe(false);
  });

  it("never locks an unrestricted item, an unknown rank or a syndicate without a ladder", () => {
    expect(isOfferingLocked(null, true, 2)).toBe(false);
    expect(isOfferingLocked(3, true, null)).toBe(false);
    expect(isOfferingLocked(3, false, 0)).toBe(false);
  });
});

describe("offering market values", () => {
  const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
  const GALLIUM = "/Lotus/Types/Items/MiscItems/Gallium";
  const SIGIL = "/Lotus/Upgrades/Skins/Sigils/ExampleSigil";
  const MISSING = "/Lotus/Types/Unknown/Mystery";
  const db = {
    [SERRATION]: { name: "Serration", category: "Mods", tradable: true },
    [GALLIUM]: { name: "Gallium", category: "Resources", tradable: true },
    [SIGIL]: { name: "Example Sigil", category: "Skins", tradable: false },
  };
  const wfm = {
    serration: {
      url_name: "serration",
      item_name: "Serration",
      gameRef: SERRATION,
      maxRank: 10,
    },
    gallium: { url_name: "gallium", item_name: "Gallium", gameRef: GALLIUM },
  };
  const offering = (itemType: string, standingCost: number, quantity?: number) => ({
    itemType,
    storeItem: itemType.replace("/Lotus/", "/Lotus/StoreItems/"),
    name: itemType,
    iconUrl: null,
    iconFallbackUrl: null,
    category: "other" as const,
    standingCost,
    creditsCost: 0,
    requiredRank: null,
    ...(quantity ? { quantity } : {}),
  });
  const items = [
    offering(SERRATION, 25000),
    offering(GALLIUM, 0, 3),
    offering(SIGIL, 1000),
    offering(MISSING, 1000),
  ];

  const SERRATION_KEY = "serration:rank-v3:r0";
  const SERRATION_MAX_KEY = "serration:rank-v3:r10";
  const priceOf = (cache: Record<string, number>) => (key: string) => cache[key] ?? null;

  it("builds rows for known items with their market slug", () => {
    const rows = offeringMarketItems(items, db, wfm);
    expect(rows.map((row) => row.internalName).sort()).toEqual([GALLIUM, SERRATION, SIGIL].sort());
    const mod = rows.find((row) => row.uniqueName === SERRATION);
    expect(mod?.inventoryGroup).toBe("mods");
    expect(mod?.marketSlug).toBe("serration");
  });

  it("reads the rank-0 price from the cache, and a max-rank-only entry gives no value", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const loaded = true;
    const rankZero = offeringValues(items, rows, {
      loaded,
      priceOf: priceOf({ [SERRATION_KEY]: 40, [SERRATION_MAX_KEY]: 90 }),
    });
    expect(rankZero.get(SERRATION)).toEqual({ plat: 40, perThousand: 1.6, loading: false });

    const maxOnly = offeringValues(items, rows, {
      loaded,
      priceOf: priceOf({ [SERRATION_MAX_KEY]: 90 }),
    });
    expect(maxOnly.get(SERRATION)).toEqual({ plat: null, perThousand: null, loading: false });
  });

  it("reads a ranked row's rank-0 price from the bare slug the snapshot stores it under", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const bareOnly = offeringValues(items, rows, {
      loaded: true,
      priceOf: priceOf({ serration: 40 }),
    });
    expect(bareOnly.get(SERRATION)).toEqual({ plat: 40, perThousand: 1.6, loading: false });

    // The rank-0 key still wins, and a max-rank entry never stands in for either.
    const both = offeringValues(items, rows, {
      loaded: true,
      priceOf: priceOf({ serration: 40, [SERRATION_KEY]: 35, [SERRATION_MAX_KEY]: 90 }),
    });
    expect(both.get(SERRATION)?.plat).toBe(35);
    const maxOnly = offeringValues(items, rows, {
      loaded: true,
      priceOf: priceOf({ [SERRATION_MAX_KEY]: 90 }),
    });
    expect(maxOnly.get(SERRATION)?.plat).toBeNull();
  });

  it("gives a Captura scene no value, as it has no market listing", () => {
    const SCENE = "/Lotus/Types/Items/MiscItems/PhotoboothTileCetusTown";
    const sceneDb = { [SCENE]: { name: "Ostron's Cetus Scene", category: "Misc", tradable: true } };
    const sceneCatalog = {
      ostrons_cetus_scene: {
        url_name: "ostrons_cetus_scene",
        item_name: "Ostron's Cetus Scene",
        gameRef: SCENE,
      },
    };
    const scenes = [offering(SCENE, 1000)];
    const rows = offeringMarketItems(scenes, sceneDb, sceneCatalog);
    expect(rows.find((row) => row.uniqueName === SCENE)?.marketSlug).toBe("ostrons_cetus_scene");
    const values = offeringValues(scenes, rows, {
      loaded: true,
      priceOf: priceOf({ ostrons_cetus_scene: 12 }),
    });
    expect(values.has(SCENE)).toBe(false);
  });

  it("prices an unranked item under its bare slug and values a stack by its quantity", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const values = offeringValues(items, rows, { loaded: true, priceOf: priceOf({ gallium: 5 }) });
    // A zero standing cost has no ratio.
    expect(values.get(GALLIUM)).toEqual({ plat: 15, perThousand: null, loading: false });
  });

  it("shows a placeholder until the cache has loaded, then a dash for a missing price", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const none = priceOf({});
    const notLoaded = offeringValues(items, rows, { loaded: false, priceOf: none });
    expect(notLoaded.get(SERRATION)).toEqual({ plat: null, perThousand: null, loading: true });
    expect(notLoaded.get(GALLIUM)?.loading).toBe(true);

    const loaded = offeringValues(items, rows, { loaded: true, priceOf: none });
    expect(loaded.get(SERRATION)).toEqual({ plat: null, perThousand: null, loading: false });
    expect(loaded.get(GALLIUM)).toEqual({ plat: null, perThousand: null, loading: false });
  });

  it("never marks a price that is cached as loading", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const values = offeringValues(items, rows, {
      loaded: false,
      priceOf: priceOf({ [SERRATION_KEY]: 40 }),
    });
    expect(values.get(SERRATION)).toEqual({ plat: 40, perThousand: 1.6, loading: false });
  });

  it("leaves untradable and unknown items without a market", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const values = offeringValues(items, rows, { loaded: true, priceOf: priceOf({}) });
    expect(values.has(SIGIL)).toBe(false);
    expect(values.has(MISSING)).toBe(false);
  });

  it("reads rank 0 only for a ranked row, and the bare slug first for the rest", () => {
    const cache = priceOf({
      "mod:rank-v3:r0": 7,
      "mod:rank-v3:r5": 70,
      thing: 3,
      "thing:rank-v3:r0": 9,
    });
    expect(cachedRankZeroPrice({ marketSlug: "mod", inventoryGroup: "mods" }, cache)).toBe(7);
    expect(cachedRankZeroPrice({ marketSlug: "thing", inventoryGroup: "misc" }, cache)).toBe(3);
    expect(cachedRankZeroPrice({ marketSlug: null, inventoryGroup: "mods" }, cache)).toBeNull();
    // A ranked row with no rank-0 key takes the bare slug, never another rank.
    const bare = priceOf({ mod: 6, "mod:rank-v3:r5": 70 });
    expect(cachedRankZeroPrice({ marketSlug: "mod", inventoryGroup: "arcanes" }, bare)).toBe(6);
    const maxOnly = priceOf({ "mod:rank-v3:r5": 70 });
    expect(cachedRankZeroPrice({ marketSlug: "mod", inventoryGroup: "mods" }, maxOnly)).toBeNull();
  });

  it("trusts the catalog for a weapon-part recipe it lists, as the Inventory does", () => {
    const AEGIS = "/Lotus/Types/Recipes/Weapons/WeaponParts/ArchSwordShieldAegis";
    const CRAFTED = "/Lotus/Types/Recipes/Weapons/WeaponParts/CraftedHiltComponent";
    const recipeDb = {
      // The item data does not flag the part tradable; warframe.market lists it.
      [AEGIS]: { name: "Centaur Aegis", category: "Misc" },
      // The item data says tradable, but the catalog has no such listing.
      [CRAFTED]: { name: "Crafted Hilt", category: "Misc", tradable: true },
    };
    const catalog = {
      centaur_aegis: {
        url_name: "centaur_aegis",
        item_name: "Centaur Aegis",
        gameRef: AEGIS,
      },
      ...wfm,
    };
    const recipes = [offering(AEGIS, 5000), offering(CRAFTED, 5000)];

    const rows = offeringMarketItems(recipes, recipeDb, catalog);
    expect(rows.find((row) => row.uniqueName === AEGIS)?.tradable).toBe(true);
    // Unlisted, so a crafted component nobody can sell: no market row at all.
    expect(rows.some((row) => row.uniqueName === CRAFTED)).toBe(false);

    const values = offeringValues(recipes, rows, { loaded: true, priceOf: priceOf({}) });
    expect(values.get(AEGIS)).toEqual({ plat: null, perThousand: null, loading: false });
    expect(values.has(CRAFTED)).toBe(false);
  });

  it("falls back to the item data for a recipe path while the catalog is empty", () => {
    const AEGIS = "/Lotus/Types/Recipes/Weapons/WeaponParts/ArchSwordShieldAegis";
    const rows = offeringMarketItems(
      [offering(AEGIS, 5000)],
      { [AEGIS]: { name: "Centaur Aegis", category: "Misc", tradable: true } },
      {},
    );
    expect(rows[0]?.tradable).toBe(true);
  });
});
