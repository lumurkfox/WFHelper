import { describe, expect, it } from "vitest";

import {
  buildFullSetItems,
  ownedFullSets,
  ownedSetPart,
} from "../../../../src/lib/inventory/fullSets.js";
import type { ItemDbEntry, ParsedItem } from "../../../../src/types/inventory.js";

const ROOT = "/Lotus/Weapons/Tenno/Pistol/AkfooPrime";
const BLUEPRINT = "/Lotus/Types/Recipes/Weapons/AkfooPrimeBlueprint";
const LINK = "/Lotus/Types/Recipes/Weapons/WeaponParts/AkfooPrimeLink";

const db: Record<string, ItemDbEntry> = {
  [ROOT]: {
    name: "Akfoo Prime",
    category: "Pistols",
    type: "Pistol",
    isPrime: true,
    tradable: true,
    components: [
      { name: "Blueprint", uniqueName: BLUEPRINT, itemCount: 1, tradable: true },
      { name: "Link", uniqueName: LINK, itemCount: 1, tradable: true },
      { name: "Link", uniqueName: LINK, itemCount: 1, tradable: true },
    ],
  } as unknown as ItemDbEntry,
  [BLUEPRINT]: {
    name: "Akfoo Prime Blueprint",
    isBuildComponent: true,
    tradable: true,
  } as ItemDbEntry,
  [LINK]: { name: "Akfoo Prime Link", isBuildComponent: true, tradable: true } as ItemDbEntry,
};

describe("buildFullSetItems", () => {
  it("merges a doubled part so one owned copy does not cover both rows", () => {
    const rows = buildFullSetItems(
      db,
      new Map([
        [BLUEPRINT, 1],
        [LINK, 1],
      ]),
    );
    const set = rows.find((row) => row.internalName.startsWith(ROOT));
    expect(set?.category).toBe("incomplete_sets");
    const link = set?.components.find((component) => component.uniqueName === LINK);
    expect(set?.components).toHaveLength(2);
    expect(link?.itemCount).toBe(2);
    expect(link?.ownedCount).toBe(1);
    expect(link?.owned).toBe(false);
  });

  it("counts a full set once both links are there", () => {
    const rows = buildFullSetItems(
      db,
      new Map([
        [LINK, 2],
        [BLUEPRINT, 1],
      ]),
    );
    const set = rows.find((row) => row.internalName.startsWith(ROOT));
    expect(set?.category).toBe("full_sets");
    expect(set?.amount).toBe(1);
  });
});

describe("ownedFullSets", () => {
  const root = { gameRef: ROOT, name: "Akfoo Prime Set" };
  const assembled = {
    name: "Akfoo Prime",
    internalName: ROOT,
    amount: 1,
    inventoryGroup: "weapons",
  } as unknown as ParsedItem;

  it("does not count the assembled weapon as a spare set", () => {
    const rows = buildFullSetItems(db, new Map([[BLUEPRINT, 1]]));

    expect(ownedFullSets(root, [assembled, ...rows])).toBe(0);
  });

  it("counts every complete spare set", () => {
    const rows = buildFullSetItems(
      db,
      new Map([
        [LINK, 4],
        [BLUEPRINT, 2],
      ]),
    );

    expect(ownedFullSets(root, [assembled, ...rows])).toBe(2);
  });

  it("matches a market reference whose casing differs from DE's", () => {
    const rows = buildFullSetItems(
      db,
      new Map([
        [LINK, 2],
        [BLUEPRINT, 1],
      ]),
    );

    expect(ownedFullSets({ gameRef: ROOT.toLowerCase(), name: "Other Name" }, rows)).toBe(1);
  });

  it("falls back to the set name when the root has no gameRef", () => {
    const rows = buildFullSetItems(
      db,
      new Map([
        [LINK, 2],
        [BLUEPRINT, 1],
      ]),
    );

    expect(ownedFullSets({ gameRef: null, name: "Akfoo Prime Set" }, rows)).toBe(1);
    expect(ownedFullSets({ gameRef: null, name: "Akfoo Prime" }, [assembled, ...rows])).toBe(0);
  });
});

describe("ownedSetPart", () => {
  const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
  const LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaShadeLaserRifle";
  const row = (internalName: string, rank: number, leveledUp: boolean) =>
    ({
      name: internalName.split("/").pop(),
      internalName,
      rank,
      leveledUp,
      amount: 1,
      inventoryGroup: "equipment",
    }) as unknown as ParsedItem;

  it("does not count ranked or levelled equipment toward a set", () => {
    const parsed = [row(SHADE, 3, true), row(LASER, 0, false)];
    const shade = ownedSetPart({ gameRef: SHADE, name: "Prisma Shade" }, parsed);
    const laser = ownedSetPart({ gameRef: LASER, name: "Prisma Burst Laser" }, parsed);

    expect([shade, laser]).toEqual([0, 1]);
    expect(ownedSetPart({ gameRef: SHADE, name: "x" }, [row(SHADE, 0, true)])).toBe(0);
  });

  it("counts an unused copy and a blueprint by gameRef or name", () => {
    const blueprint = {
      name: "Akfoo Prime Blueprint",
      internalName: BLUEPRINT,
      rank: 0,
      amount: 2,
      inventoryGroup: "misc",
    } as unknown as ParsedItem;

    expect(ownedSetPart({ gameRef: SHADE, name: "x" }, [row(SHADE, 0, false)])).toBe(1);
    expect(ownedSetPart({ gameRef: null, name: "Akfoo Prime Blueprint" }, [blueprint])).toBe(2);
  });
});
