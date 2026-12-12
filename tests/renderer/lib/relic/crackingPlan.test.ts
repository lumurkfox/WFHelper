import { describe, expect, it } from "vitest";

import { buildSafetyContext } from "../../../../src/lib/inventory/safetyRules.js";
import { buildMasteryPlan } from "../../../../src/lib/masteryPlanner.js";
import { buildCrackingPlan } from "../../../../src/lib/relic/crackingPlan.js";
import type { RewardNeedContext } from "../../../../src/lib/relic/rewardNeed.js";
import type { DropInfo, ItemDbEntry } from "../../../../src/types/inventory.js";
import type { OwnedCounts, RelicGroup, RelicReward } from "../../../../src/types/relics.js";

const barrel = "/Lotus/Types/Recipes/Weapons/PrimeLexBarrel";
const chassis = "/Lotus/Types/Recipes/Warframes/SarynPrimeChassisComponent";
const link = "/Lotus/Types/Recipes/Weapons/AkbroncoLink";
const db: Record<string, ItemDbEntry> = {
  [barrel]: { name: "Lex Prime Barrel" },
  [chassis]: { name: "Saryn Prime Chassis" },
  [link]: { name: "Akbronco Link" },
};

function pin(name: string, part: string, count = 1) {
  const uniqueName = "/Lotus/" + name;
  db[uniqueName] = {
    name,
    recipe: {
      buildPrice: 0,
      buildTime: 0,
      num: 1,
      ingredients: [{ uniqueName: part, count }],
    },
  };
  return { name, uniqueName, imageUrl: null, masteryXpRemaining: 100 };
}

const lex = pin("Lex Prime", barrel);
const saryn = pin("Saryn Prime", chassis);
const akbronco = pin("Akbronco", link);
const copies = { intact: 3, exceptional: 0, flawless: 0, radiant: 1 };

function reward(part: string, chance = 2): RelicReward {
  return {
    name: db[part].name ?? part,
    uniqueName: part,
    rarity: "Rare",
    chance,
    urlName: null,
    ducats: 100,
  };
}

function relic(key: string, vaulted: boolean, ...rewards: RelicReward[]): RelicGroup {
  const [tier, code] = key.split(" ");
  return {
    key,
    name: key,
    tier,
    code,
    vaulted,
    imageUrl: null,
    qualities: {
      intact: { uniqueName: null, rewards },
      radiant: { uniqueName: null, rewards: rewards.map((r) => ({ ...r, chance: r.chance * 2 })) },
    },
  };
}

function plan(
  groups: RelicGroup[],
  counts: OwnedCounts | null,
  pins = [lex, saryn],
  {
    owned = new Map<string, number>(),
    mastered = new Set<string>(),
    varzia = new Set<string>(),
    held = false,
    dropsFor = () => [],
  }: {
    owned?: Map<string, number>;
    mastered?: Set<string>;
    varzia?: Set<string>;
    held?: boolean;
    dropsFor?: (part: { uniqueName: string }, item: { uniqueName: string }) => DropInfo[];
  } = {},
) {
  const ctx: RewardNeedContext = {
    safety: buildSafetyContext({ itemDb: db, ownedCounts: owned }),
    building: new Set(),
    mastery: new Map([...mastered].map((key) => [key, "mastered"])),
    uniqueNameOf: (r) => r.uniqueName ?? null,
    ownedByName: () => held,
  };
  return buildCrackingPlan(
    buildMasteryPlan(pins, db, owned).items,
    { groups: Object.fromEntries(groups.map((g) => [g.key, g])), byUniqueName: {} },
    counts,
    ctx,
    dropsFor,
    varzia,
  );
}

describe("buildCrackingPlan", () => {
  const lith = relic("Lith L1", false, reward(barrel));

  it.each([
    { location: "Axi V8 Relic (Radiant)" },
    { location: "Other", type: "Relic" },
    { location: "Other", type: "relic" },
    { location: "Lith L1" },
  ])("omits a part with a relic drop when the relic DB has no matching reward (%j)", (drop) => {
    const result = plan([lith], {}, [saryn], {
      dropsFor: () => [drop, { location: "Earth" }],
    });
    expect(result.nonRelicParts).toEqual([]);
  });

  it("ranks only non-relic sources for missing parts and counts the rest", () => {
    const drops = [
      { location: "Earth", chance: 0.5 },
      { location: "Mars", rotation: "C", chance: 5 },
      { location: "Venus", chance: 0.1 },
      { location: "Lua", chance: 10 },
    ];
    const result = plan([lith], {}, [lex, akbronco], {
      dropsFor: (part, item) => {
        expect(part.uniqueName).toBe(link);
        expect(item.uniqueName).toBe(akbronco.uniqueName);
        return drops;
      },
    });
    expect(result.nonRelicParts).toMatchObject([
      {
        part: { uniqueName: link },
        item: { uniqueName: akbronco.uniqueName },
        sources: [drops[3], drops[1], drops[0]],
        more: 1,
      },
    ]);
  });

  it("keeps unknown locations even when no relic parts are missing", () => {
    expect(plan([], {}, [akbronco])).toMatchObject({
      hasMissingRelicParts: false,
      nonRelicParts: [{ part: { uniqueName: link }, sources: [], more: 0 }],
    });
  });

  it("omits owned parts, consumables and rewards of unowned relics", () => {
    const forma = "/Lotus/Types/Recipes/Components/FormaBlueprint";
    db[forma] = { name: "Forma Blueprint" };
    const pinned = pin("Requires Forma", forma);
    expect(
      plan([lith], {}, [lex, akbronco, pinned], {
        owned: new Map([[link, 1]]),
      }).nonRelicParts,
    ).toEqual([]);
  });

  it("separates owned and unowned eras in game order, omitting empty refinements", () => {
    const eras = ["Lith", "Meso", "Neo", "Axi", "Requiem"];
    const groups = [...eras]
      .reverse()
      .flatMap((era) => [
        relic(era + " B1", false, reward(barrel)),
        relic(era + " A1", false, reward(barrel)),
      ]);
    const counts = Object.fromEntries(eras.map((era) => [era + " B1", copies]));
    const { owned, notOwned } = plan(groups, counts);
    expect(owned.map((g) => g.era)).toEqual(eras);
    expect(notOwned.map((g) => g.era)).toEqual(eras);
    expect(owned[0].rows[0]).toMatchObject({
      group: { key: "Lith B1" },
      copies: [
        { quality: "intact", count: 3 },
        { quality: "radiant", count: 1 },
      ],
      quality: "radiant",
    });
    expect(notOwned[0].rows[0]).not.toHaveProperty("copies");
    expect(notOwned[0].rows[0].quality).toBe("intact");
  });

  it("counts distinct parts once across refinements and includes only pinned needs in odds", () => {
    const both = relic("Neo B1", true, reward(barrel), {
      ...reward(chassis, 5),
      uniqueName: chassis.replace("Component", "Blueprint"),
      name: "Saryn Prime Chassis Blueprint",
    });
    const row = plan([both], { [both.key]: copies }).owned[0].rows[0];
    expect(row.partCount).toBe(2);
    expect(row.parts.map(({ item, part }) => [item.name, part.uniqueName])).toEqual([
      [lex.name, barrel],
      [saryn.name, chassis],
    ]);
    expect(row.needChance).toBeCloseTo(0.14);
    const single = plan([both], {}, [lex]).notOwned[0].rows[0];
    expect(single.partCount).toBe(1);
    expect(single.needChance).toBeCloseTo(0.02);
  });

  it("orders both lists by vault need then chance, including Varzia availability", () => {
    const groups = [
      relic("Lith A1", true, reward(barrel, 20)),
      relic("Lith B1", true, reward(chassis)),
      relic("Lith C1", true, reward(chassis, 5)),
      relic("Lith D1", true, reward(barrel, 10)),
    ];
    const stock = new Set(["Lith A1"]);
    const all = Object.fromEntries(groups.map((g) => [g.key, copies]));
    const run = (counts: OwnedCounts) => plan(groups, counts, [lex, saryn], { varzia: stock });
    for (const list of [run(all).owned, run({}).notOwned]) {
      expect(list[0].rows.map((r) => [r.group.code, r.needLevel])).toEqual([
        ["C1", "vaultOnly"],
        ["B1", "vaultOnly"],
        ["D1", "alsoUnvaulted"],
        ["A1", "farmable"],
      ]);
    }
  });

  it("removes sources on acquisition, unpinning or mastery", () => {
    const counts = { [lith.key]: copies };
    expect(plan([lith], counts).owned).toHaveLength(1);
    expect(plan([lith], counts, [lex], { owned: new Map([[barrel, 1]]) }).owned).toEqual([]);
    expect(plan([lith], counts, [saryn]).owned).toEqual([]);
    expect(plan([lith], counts, [lex], { mastered: new Set([lex.uniqueName]) }).owned).toEqual([]);
  });

  it("keeps relics for a pinned part that needs two copies when one is held", () => {
    const pinned = pin("Dual Lex Prime", barrel, 2);
    const result = plan([lith], { [lith.key]: copies }, [pinned], {
      owned: new Map([[barrel, 1]]),
      held: true,
    });

    expect(result.hasMissingRelicParts).toBe(true);
    expect(result.owned[0].rows[0]).toMatchObject({
      group: { key: lith.key },
      parts: [{ part: { uniqueName: barrel, needed: 2, owned: 1, missing: 1 } }],
    });
  });

  it("distinguishes no pins, no eligible Prime drops, absent inventory and zero relics", () => {
    expect(plan([lith], {}, [])).toMatchObject({ hasPins: false, hasMissingRelicParts: false });
    expect(plan([relic("Axi A1", false, reward(link))], {}, [akbronco])).toMatchObject({
      hasPins: true,
      hasMissingRelicParts: false,
      nonRelicParts: [],
      owned: [],
      notOwned: [],
    });
    expect(plan([lith], null)).toMatchObject({ inventoryLoaded: false, owned: [], notOwned: [] });
    const zero = plan([lith], {});
    expect(zero).toMatchObject({ inventoryLoaded: true, hasMissingRelicParts: true, owned: [] });
    expect(zero.notOwned).toHaveLength(1);
  });
});
