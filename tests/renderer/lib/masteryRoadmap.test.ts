import { describe, expect, it } from "vitest";

import {
  buildMasteryRoadmap,
  componentMarketSlug,
  componentPartState,
  componentBuildingUnits,
  estimateMasteryPurchaseCost,
  foundryUnitsByProduct,
  masteryBuildReadiness,
  masteryCraftableCount,
  masteryPartCounts,
  masteryPartRows,
  roadmapResourcesShort,
  type MasteryComponentPrice,
  type MasteryRoadmapSourceItem,
} from "../../../src/lib/masteryRoadmap.js";
import type { ComponentInfo, ItemDbEntry } from "../../../src/types/inventory.js";
import type { OwnedCounts, RelicDatabase, RelicReward } from "../../../src/types/relics.js";

function item(overrides: Partial<MasteryRoadmapSourceItem>): MasteryRoadmapSourceItem {
  return {
    name: "Item",
    internalName: "/Item",
    imageUrl: null,
    category: "Primary",
    categoryLabel: "Primary",
    status: "missing",
    rank: 0,
    maxRank: 30,
    isPrime: false,
    masteryReq: 0,
    vaulted: false,
    tradable: true,
    description: "",
    masteryXpRemaining: 3_000,
    platinum: null,
    estimatedCost: null,
    owned: false,
    foundryState: undefined,
    components: [],
    drops: [],
    wikiaUrl: null,
    ...overrides,
  };
}

function relicInventory(
  rewards: RelicReward[],
  count: number,
): { db: RelicDatabase; owned: OwnedCounts } {
  return {
    db: {
      groups: {
        "Lith T1": {
          key: "Lith T1",
          name: "Lith T1",
          tier: "Lith",
          code: "T1",
          imageUrl: null,
          qualities: { intact: { uniqueName: "/Relic", rewards } },
        },
      },
      byUniqueName: {},
    },
    owned: {
      "Lith T1": { intact: count, exceptional: 0, flawless: 0, radiant: 0 },
    },
  };
}

function reward(name: string, uniqueName: string, chance: number): RelicReward {
  return { name, uniqueName, chance, rarity: "Common", urlName: null, ducats: null };
}

describe("buildMasteryRoadmap", () => {
  it("orders directly actionable items before Foundry actions", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Buildable", foundryState: "buildable" }),
      item({ name: "Claimable", foundryState: "claimable" }),
      item({ name: "Owned", status: "progress", owned: true }),
    ]);

    expect(roadmap.easy.map((entry) => entry.name)).toEqual(["Owned", "Claimable", "Buildable"]);
  });

  it("tells an ungilded modular build to gild before levelling", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Claimable", foundryState: "claimable" }),
      item({ name: "Mote Prism", status: "progress", owned: true, needsGilding: true }),
      item({ name: "Owned", status: "progress", owned: true }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Owned", "owned"],
      ["Mote Prism", "gild"],
      ["Claimable", "claimable"],
    ]);
  });

  it("recommends claiming an item whose remaining parts all sit in the Foundry", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Nekros",
        estimatedCost: 30,
        components: [
          { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Neuroptics", itemCount: 1, ownedCount: 0, building: true },
          { name: "Chassis", itemCount: 1, ownedCount: 0, building: true },
          { name: "Systems", itemCount: 1, ownedCount: 0, building: true },
          { name: "Orokin Cell", itemCount: 3, ownedCount: 3 },
        ],
      }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Nekros", "foundryParts"],
    ]);
    expect(roadmap.platinum).toEqual([]);
  });

  it("does not call a set buildable while its parts are only held as blueprints", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Baruuk",
        foundryState: "buildable",
        components: [
          { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Neuroptics", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
          { name: "Chassis", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
          { name: "Systems", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
          { name: "Orokin Cell", itemCount: 3, ownedCount: 3, owned: true },
        ],
      }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Baruuk", "craftParts"],
    ]);
  });

  it("still calls a set buildable once every part is built", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Baruuk",
        foundryState: "buildable",
        components: [
          { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Neuroptics", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Chassis", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Systems", itemCount: 1, ownedCount: 1, owned: true },
        ],
      }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Baruuk", "buildable"],
    ]);
  });

  it("keeps a set waiting on crafted parts between the Foundry and Market states", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Mag",
        marketBuyable: true,
        marketCredits: 25_000,
        components: [{ name: "Blueprint", itemCount: 1, ownedCount: 0 }],
      }),
      item({
        name: "Baruuk",
        components: [
          { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
          { name: "Systems", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
        ],
      }),
      item({
        name: "Nekros",
        components: [{ name: "Neuroptics", itemCount: 1, ownedCount: 0, building: true }],
      }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Nekros", "foundryParts"],
      ["Baruuk", "craftParts"],
      ["Mag", "marketBlueprint"],
    ]);
  });

  it("keeps an item with a short build resource out of the Foundry recommendation", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Nekros",
        components: [
          { name: "Neuroptics", itemCount: 1, ownedCount: 0, building: true },
          { name: "Orokin Cell", itemCount: 3, ownedCount: 1 },
        ],
      }),
    ]);

    expect(roadmap.easy).toEqual([]);
  });

  it("still skips a mastered item whose parts sit in the Foundry", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Mastered",
        status: "mastered",
        components: [{ name: "Neuroptics", itemCount: 1, ownedCount: 0, building: true }],
      }),
    ]);

    expect(roadmap.easy).toEqual([]);
  });

  it("offers a Market blueprint after everything the Foundry can already finish", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Mag",
        marketBuyable: true,
        marketCredits: 25_000,
        components: [{ name: "Blueprint", itemCount: 1, ownedCount: 0 }],
      }),
      item({ name: "Claimable", foundryState: "claimable" }),
      item({
        name: "Nekros",
        components: [{ name: "Neuroptics", itemCount: 1, ownedCount: 0, building: true }],
      }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Claimable", "claimable"],
      ["Nekros", "foundryParts"],
      ["Mag", "marketBlueprint"],
    ]);
    expect(roadmap.easy[2].marketCredits).toBe(25_000);
  });

  it("leaves a Market item alone while a part other than the blueprint is missing", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Mag",
        marketBuyable: true,
        marketCredits: 25_000,
        components: [
          { name: "Blueprint", itemCount: 1, ownedCount: 0 },
          { name: "Chassis", itemCount: 1, ownedCount: 0 },
        ],
      }),
    ]);

    expect(roadmap.easy).toEqual([]);
  });

  it("keeps a Market blueprint with no listed price", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Unpriced",
        marketBuyable: true,
        components: [{ name: "Blueprint", itemCount: 1, ownedCount: 0 }],
      }),
    ]);

    expect(roadmap.easy.map((entry) => entry.access)).toEqual(["marketBlueprint"]);
    expect(roadmap.easy[0].marketCredits).toBeUndefined();
  });

  it("prefers an owned item over its Market blueprint", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Ash", status: "progress", owned: true, marketBuyable: true, marketCredits: 1 }),
    ]);

    expect(roadmap.easy.map((entry) => entry.access)).toEqual(["owned"]);
  });

  it("skips a mastered item that is still sold in the Market", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Mastered", status: "mastered", marketBuyable: true, marketCredits: 15_000 }),
    ]);

    expect(roadmap.easy).toEqual([]);
    expect(roadmap.relics).toEqual([]);
    expect(roadmap.platinum).toEqual([]);
  });

  it("carries the dojo research tag into every tab", () => {
    const { db, owned } = relicInventory([reward("Kompressa Part", "/Part", 100)], 1);
    const roadmap = buildMasteryRoadmap(
      [
        item({
          name: "Kompressa",
          dojoResearch: true,
          platinum: 20,
          estimatedCost: 20,
          components: [{ name: "Part", uniqueName: "/Part" }],
        }),
        item({ name: "Dera", dojoResearch: true, status: "progress", owned: true }),
      ],
      db,
      owned,
    );

    expect(roadmap.easy[0].dojoResearch).toBe(true);
    expect(roadmap.relics[0].dojoResearch).toBe(true);
    expect(roadmap.platinum[0].dojoResearch).toBe(true);
  });

  it("gives a Market blueprint that is also dojo research one access state and the tag", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Both",
        marketBuyable: true,
        marketCredits: 30_000,
        dojoResearch: true,
        components: [{ name: "Blueprint", itemCount: 1, ownedCount: 0 }],
      }),
    ]);

    expect(roadmap.easy).toHaveLength(1);
    expect(roadmap.easy[0].access).toBe("marketBlueprint");
    expect(roadmap.easy[0].dojoResearch).toBe(true);
  });

  it("leaves an item DE does not sell out of the Market state", () => {
    const roadmap = buildMasteryRoadmap([item({ name: "Dread", dojoResearch: true })]);

    expect(roadmap.easy).toEqual([]);
  });

  it("carries the mastery requirement into every tab", () => {
    const { db, owned } = relicInventory([reward("Kompressa Part", "/Part", 100)], 1);
    const roadmap = buildMasteryRoadmap(
      [
        item({
          name: "Kompressa",
          masteryReq: 13,
          platinum: 20,
          estimatedCost: 20,
          components: [{ name: "Part", uniqueName: "/Part" }],
        }),
        item({ name: "Owned", masteryReq: 5, status: "progress", owned: true }),
      ],
      db,
      owned,
    );

    expect(roadmap.easy[0].masteryReq).toBe(5);
    expect(roadmap.relics[0].masteryReq).toBe(13);
    expect(roadmap.platinum[0].masteryReq).toBe(13);
  });

  it("ranks purchases by remaining XP per platinum", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Efficient", platinum: 10, estimatedCost: 10, masteryXpRemaining: 3_000 }),
      item({ name: "Expensive", platinum: 40, estimatedCost: 40, masteryXpRemaining: 6_000 }),
    ]);

    expect(roadmap.platinum.map((entry) => entry.name)).toEqual(["Efficient", "Expensive"]);
    expect(roadmap.platinum[0].xpPerPlatinum).toBe(300);
  });

  it("excludes mastered, unpriced, and already actionable items from purchases", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Mastered", status: "mastered", platinum: 5, estimatedCost: 5 }),
      item({ name: "Unpriced" }),
      item({ name: "Owned", owned: true, platinum: 5, estimatedCost: 5 }),
    ]);

    expect(roadmap.platinum).toEqual([]);
    expect(roadmap.easy.map((entry) => entry.name)).toEqual(["Owned"]);
  });

  it("does not treat sold partial-progress items as owned", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Sold Partial",
        status: "progress",
        currentlyOwned: false,
        platinum: 10,
        estimatedCost: 10,
      }),
    ]);

    expect(roadmap.easy).toEqual([]);
    expect(roadmap.platinum.map((entry) => entry.name)).toEqual(["Sold Partial"]);
  });

  it("calculates the exact chance of getting every missing part from owned relics", () => {
    const { db, owned } = relicInventory(
      [reward("Item Part A", "/PartA", 50), reward("Item Part B", "/PartB", 50)],
      2,
    );
    const roadmap = buildMasteryRoadmap(
      [
        item({
          components: [
            { name: "Part A", uniqueName: "/PartA" },
            { name: "Part B", uniqueName: "/PartB" },
          ],
        }),
      ],
      db,
      owned,
    );

    expect(roadmap.relics).toHaveLength(1);
    expect(roadmap.relics[0].relicProbability).toBeCloseTo(0.5);
    expect(roadmap.relics[0].relevantRelicCount).toBe(2);
  });

  it("ignores owned parts and orders relic recommendations by completion chance", () => {
    const { db, owned } = relicInventory(
      [reward("Low Part", "/Low", 20), reward("High Part", "/High", 50)],
      1,
    );
    const roadmap = buildMasteryRoadmap(
      [
        item({ name: "Low", components: [{ name: "Part", uniqueName: "/Low" }] }),
        item({
          name: "High",
          components: [
            { name: "Already owned", uniqueName: "/Unavailable", owned: true },
            { name: "Part", uniqueName: "/High" },
          ],
        }),
      ],
      db,
      owned,
    );

    expect(roadmap.relics.map((entry) => entry.name)).toEqual(["High", "Low"]);
    expect(roadmap.relics.map((entry) => entry.relicProbability)).toEqual([0.5, 0.2]);
  });

  it("omits items when owned relics cannot supply every missing copy", () => {
    const { db, owned } = relicInventory([reward("Item Part", "/Part", 100)], 1);
    const roadmap = buildMasteryRoadmap(
      [item({ components: [{ name: "Part", uniqueName: "/Part", itemCount: 2 }] })],
      db,
      owned,
    );

    expect(roadmap.relics).toEqual([]);
  });

  it("matches parent-prefixed relic rewards when component paths are unavailable", () => {
    const { db, owned } = relicInventory([reward("Boar Prime Blueprint", "", 100)], 1);
    const roadmap = buildMasteryRoadmap(
      [item({ name: "Boar Prime", components: [{ name: "Blueprint" }] })],
      db,
      owned,
    );

    expect(roadmap.relics[0]?.relicProbability).toBe(1);
  });
});

describe("masteryPartCounts", () => {
  const countOf = (components: ComponentInfo[]) =>
    masteryPartCounts(components.map(componentPartState));

  it("counts every part as owned when the set is fully built", () => {
    expect(
      countOf([
        { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
        { name: "Neuroptics", itemCount: 1, ownedCount: 1, owned: true },
        { name: "Chassis", itemCount: 1, ownedCount: 1, owned: true },
      ]),
    ).toEqual({ total: 3, built: 3, craftable: 0 });
  });

  it("splits parts held only as blueprints out of the owned count", () => {
    expect(
      countOf([
        { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
        { name: "Neuroptics", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
        { name: "Chassis", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
        { name: "Systems", itemCount: 1, ownedCount: 1, owned: true, blueprintHeld: true },
        { name: "Orokin Cell", itemCount: 3, ownedCount: 3 },
      ]),
    ).toEqual({ total: 5, built: 2, craftable: 3 });
  });

  it("leaves missing parts out of both counts", () => {
    expect(
      countOf([
        { name: "Blueprint", itemCount: 1, ownedCount: 1, owned: true },
        { name: "Barrel", itemCount: 2, ownedCount: 1 },
        { name: "Receiver", itemCount: 1, ownedCount: 0, building: true },
      ]),
    ).toEqual({ total: 3, built: 1, craftable: 0 });
  });

  it("reads a part covered by its count alone as held for the counts and the readiness", () => {
    const components: ComponentInfo[] = [
      { name: "Blueprint", itemCount: 1, ownedCount: 1 },
      { name: "Systems", itemCount: 1, ownedCount: 1, blueprintHeld: true },
    ];

    expect(countOf(components)).toEqual({ total: 2, built: 1, craftable: 1 });
    expect(masteryBuildReadiness(components)).toBe("craftParts");
    expect(
      masteryBuildReadiness([...components, { name: "Barrel", itemCount: 2, ownedCount: 1 }]),
    ).toBe(null);
  });
});

describe("estimateMasteryPurchaseCost", () => {
  it("prices only the last missing part of a nearly complete set", () => {
    const components = [
      { name: "Blueprint", owned: true },
      { name: "Barrel", owned: false },
      { name: "Receiver", owned: true },
      { name: "Stock", owned: true },
    ];

    expect(
      estimateMasteryPurchaseCost(40, components, (component) =>
        component.name === "Barrel" ? 7 : null,
      ),
    ).toBe(7);
  });

  it("uses the cheaper of a complete set and all missing components", () => {
    const components = [
      { name: "Blueprint", itemCount: 1, ownedCount: 0 },
      { name: "Barrel", itemCount: 2, ownedCount: 1 },
      { name: "Receiver", itemCount: 1, owned: true },
    ];
    const prices = new Map([
      ["Blueprint", 8],
      ["Barrel", 5],
    ]);

    expect(
      estimateMasteryPurchaseCost(
        20,
        components,
        (component) => prices.get(component.name) ?? null,
      ),
    ).toBe(13);
    expect(
      estimateMasteryPurchaseCost(
        10,
        components,
        (component) => prices.get(component.name) ?? null,
      ),
    ).toBe(10);
  });

  it("finds a part's market slug through the parent name or a uniqueName alias", () => {
    const lookup = {
      "odonata prime wings blueprint": {
        url_name: "odonata_prime_wings_blueprint",
        item_name: "Odonata Prime Wings Blueprint",
      },
      "braton prime barrel": { url_name: "braton_prime_barrel", item_name: "Braton Prime Barrel" },
      "/lotus/types/recipes/weapons/akbroncoprimelinkblueprint": {
        url_name: "akbronco_prime_link",
        item_name: "Akbronco Prime Link",
      },
    };
    expect(componentMarketSlug("Odonata Prime", { name: "Wings" }, lookup)).toBe(
      "odonata_prime_wings_blueprint",
    );
    expect(componentMarketSlug("Braton Prime", { name: "Braton Prime Barrel" }, lookup)).toBe(
      "braton_prime_barrel",
    );
    expect(
      componentMarketSlug(
        "Akbronco Prime",
        { name: "Link", uniqueName: "/Lotus/Types/Recipes/Weapons/AkbroncoPrimeLink" },
        lookup,
      ),
    ).toBe("akbronco_prime_link");
    expect(componentMarketSlug("Nekros", { name: "Neuroptics" }, lookup)).toBeNull();
  });

  it("gives no estimate when a missing component has no price", () => {
    expect(
      estimateMasteryPurchaseCost(25, [{ name: "Unknown", owned: false }], () => null),
    ).toBeNull();
  });

  it("prices only missing copies when another copy is building", () => {
    expect(
      estimateMasteryPurchaseCost(
        20,
        [{ name: "Blade", itemCount: 2, ownedCount: 0, building: true }],
        () => 3,
      ),
    ).toBe(3);
  });
});

describe("masteryPartRows", () => {
  const FRAME = "/Lotus/Powersuits/Caliban/CalibanPrime";
  const CHASSIS = "/Lotus/Types/Recipes/WarframeRecipes/CalibanPrimeChassisComponent";
  const FRAME_BP = "/Lotus/Types/Recipes/WarframeRecipes/CalibanPrimeBlueprint";
  const OROKIN_CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";
  const SALVAGE = "/Lotus/Types/Items/MiscItems/Salvage";

  const db: Record<string, ItemDbEntry> = {
    [FRAME]: { name: "Caliban Prime", masterable: true },
    [CHASSIS]: { name: "Chassis", isBuildComponent: true, componentOf: FRAME },
    [FRAME_BP]: { name: "Blueprint", buildsProduct: FRAME },
    [OROKIN_CELL]: { name: "Orokin Cell" },
    [SALVAGE]: { name: "Salvage" },
  };

  it("drops raw materials so they cannot read as parts to craft", () => {
    const rows = masteryPartRows(
      [
        { uniqueName: FRAME_BP },
        { uniqueName: CHASSIS },
        { uniqueName: OROKIN_CELL },
        { uniqueName: SALVAGE },
      ],
      db,
    );

    expect(rows.map((row) => row.uniqueName)).toEqual([FRAME_BP, CHASSIS]);
  });

  it("leaves a resource-only recipe with no parts to tally", () => {
    const rows = masteryPartRows([{ uniqueName: OROKIN_CELL }, { uniqueName: SALVAGE }], db);
    expect(rows).toEqual([]);
  });

  it("counts only real parts as craftable, whatever state a resource reads", () => {
    const rows = [{ uniqueName: FRAME_BP }, { uniqueName: CHASSIS }, { uniqueName: OROKIN_CELL }];
    expect(masteryCraftableCount(rows, () => "blueprint", db)).toBe(2);
  });

  it("keeps every recipe row in the total so a missing resource still shows", () => {
    const rows: ComponentInfo[] = [
      { name: "Blueprint", uniqueName: FRAME_BP, ownedCount: 1, itemCount: 1 },
      { name: "Chassis", uniqueName: CHASSIS, ownedCount: 0, itemCount: 1 },
      { name: "Orokin Cell", uniqueName: OROKIN_CELL, ownedCount: 0, itemCount: 5 },
    ];
    expect(masteryPartCounts(rows.map(componentPartState)).total).toBe(3);
  });
});

describe("farmed resources in the roadmap", () => {
  const CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";
  const cellsShort = { name: "Orokin Cell", uniqueName: CELL, itemCount: 10, ownedCount: 4 };

  it("keeps a relic plan when the only other shortfall is Orokin Cells", () => {
    const { db, owned } = relicInventory([reward("Vitrica Prime Blade", "/Blade", 20)], 1);
    const roadmap = buildMasteryRoadmap(
      [
        item({
          name: "Vitrica Prime",
          components: [
            { name: "Blueprint", uniqueName: "/Bp", owned: true },
            { name: "Blade", uniqueName: "/Blade" },
            cellsShort,
          ],
        }),
      ],
      db,
      owned,
    );

    expect(roadmap.relics.map((entry) => entry.name)).toEqual(["Vitrica Prime"]);
    expect(roadmap.relics[0].relicProbability).toBeCloseTo(0.2);
  });

  it("prices the missing parts and leaves the unsold Orokin Cells out", () => {
    expect(
      estimateMasteryPurchaseCost(
        60,
        [{ name: "Blueprint", owned: true }, { name: "Blade", owned: false }, cellsShort],
        (component) => (component.name === "Blade" ? 9 : "unlisted"),
      ),
    ).toBe(9);
  });

  it("lists an item whose parts are all in hand under Easy as short on resources", () => {
    const { db, owned } = relicInventory([reward("Other Part", "/Other", 100)], 3);
    const roadmap = buildMasteryRoadmap(
      [
        item({
          name: "Kullervo",
          platinum: 50,
          components: [
            { name: "Blueprint", uniqueName: "/Bp", owned: true },
            { name: "Chassis", uniqueName: "/Chassis", owned: true },
            cellsShort,
          ],
        }),
        item({ name: "Mag", foundryState: "buildable" }),
      ],
      db,
      owned,
    );

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Mag", "buildable"],
      ["Kullervo", "needsResources"],
    ]);
    expect(roadmap.relics).toEqual([]);
    expect(roadmap.platinum).toEqual([]);
  });

  it("still offers a Market blueprint when Orokin Cells are short too", () => {
    const roadmap = buildMasteryRoadmap([
      item({
        name: "Rhino",
        marketBuyable: true,
        components: [{ name: "Blueprint", uniqueName: "/Bp", ownedCount: 0 }, cellsShort],
      }),
    ]);

    expect(roadmap.easy.map((entry) => entry.access)).toEqual(["marketBlueprint"]);
  });

  it("reports how many of each resource are still short", () => {
    expect(
      roadmapResourcesShort({
        access: "platinum",
        components: [
          { name: "Blade", uniqueName: "/Blade" },
          cellsShort,
          {
            name: "Argon Crystal",
            uniqueName: "/Lotus/Types/Items/MiscItems/ArgonCrystal",
            itemCount: 1,
            ownedCount: 1,
          },
        ],
      }).map(({ component, count }) => [component.name, count]),
    ).toEqual([["Orokin Cell", 6]]);
  });

  describe("resources outside the MiscItems path", () => {
    const PATHOS_CLAMP = "/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem";
    const clampsShort = {
      name: "Pathos Clamp",
      uniqueName: PATHOS_CLAMP,
      itemCount: 10,
      ownedCount: 4,
    };
    const kullervo = (clamp: ComponentInfo) =>
      item({
        name: "Kullervo",
        platinum: 50,
        components: [
          { name: "Blueprint", uniqueName: "/Bp", owned: true },
          { name: "Chassis", uniqueName: "/Chassis", owned: true },
          clamp,
        ],
      });

    it("lands Kullervo in Easy as short on resources once the catalog flags the clamp", () => {
      const roadmap = buildMasteryRoadmap([kullervo({ ...clampsShort, resource: true })]);

      expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
        ["Kullervo", "needsResources"],
      ]);
      expect(roadmapResourcesShort(roadmap.easy[0]).map(({ count }) => count)).toEqual([6]);
    });

    it("trusts the flag over the path in both directions", () => {
      const cell = { ...cellsShort, resource: false };
      const roadmap = buildMasteryRoadmap([kullervo(cell)]);

      expect(roadmap.easy).toEqual([]);
    });

    it("reads an unflagged clamp as a missing part, as before", () => {
      expect(buildMasteryRoadmap([kullervo(clampsShort)]).easy).toEqual([]);
    });
  });

  describe("Necramech engine", () => {
    const engine = {
      name: "Voidrig Engine",
      uniqueName:
        "/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/NecromechPartEngineItem",
      resource: false,
    };
    const voidrig = (components: ComponentInfo[]) =>
      item({ name: "Voidrig", platinum: 100, components });

    it("prices an engine that is the only missing piece", () => {
      expect(
        estimateMasteryPurchaseCost(
          null,
          [{ name: "Blueprint", owned: true }, engine],
          (component) => (component.name === "Voidrig Engine" ? 40 : null),
        ),
      ).toBe(40);
    });

    it("prices the engine alongside another missing part", () => {
      expect(
        estimateMasteryPurchaseCost(
          null,
          [{ name: "Capsule", owned: false }, engine],
          (component) => (component.name === "Voidrig Engine" ? 40 : 25),
        ),
      ).toBe(65);
    });

    it("does not file a Voidrig missing only its engine as short on resources", () => {
      const roadmap = buildMasteryRoadmap([
        voidrig([{ name: "Blueprint", uniqueName: "/Bp", owned: true }, engine]),
      ]);

      expect(roadmap.easy.map((entry) => entry.access)).not.toContain("needsResources");
      expect(roadmapResourcesShort({ access: "platinum", components: [engine] })).toEqual([]);
    });
  });

  describe("resources in the Foundry", () => {
    const alloy = (extra: Partial<ComponentInfo>): ComponentInfo => ({
      name: "Fersteel Alloy",
      uniqueName: "/Lotus/Types/Items/Gems/Eidolon/UncommonOreAAlloyAItem",
      itemCount: 15,
      ownedCount: 0,
      resource: true,
      building: true,
      ...extra,
    });
    const kit = (component: ComponentInfo) => ({
      access: "platinum" as const,
      components: [component],
    });

    it("counts a whole batch against the need", () => {
      expect(roadmapResourcesShort(kit(alloy({ buildingUnits: 20 })))).toEqual([]);
      const roadmap = buildMasteryRoadmap([
        item({
          name: "Kullervo",
          components: [
            { name: "Blueprint", uniqueName: "/Bp", owned: true },
            alloy({ buildingUnits: 20 }),
          ],
        }),
      ]);
      expect(roadmap.easy.map((entry) => entry.access)).not.toContain("needsResources");
    });

    it("reports what a smaller batch leaves short", () => {
      expect(
        roadmapResourcesShort(kit(alloy({ buildingUnits: 10 }))).map(({ count }) => count),
      ).toEqual([5]);
    });

    it("keeps one unit per build when no batch size is known", () => {
      expect(roadmapResourcesShort(kit(alloy({}))).map(({ count }) => count)).toEqual([14]);
    });
  });

  describe("roadmapResourcesShort", () => {
    const parts = [{ name: "Blueprint", uniqueName: "/Bp", owned: true }, cellsShort];

    it.each(["claimable", "building"] as const)(
      "names nothing for an item already %s in the Foundry",
      (foundryState) => {
        const roadmap = buildMasteryRoadmap([
          item({ name: "Kullervo", foundryState, components: parts }),
        ]);

        expect(roadmap.easy.map((entry) => entry.access)).toEqual([foundryState]);
        expect(roadmapResourcesShort(roadmap.easy[0])).toEqual([]);
      },
    );

    it("names nothing for an owned or gilded item", () => {
      expect(roadmapResourcesShort({ access: "owned", components: parts })).toEqual([]);
      expect(roadmapResourcesShort({ access: "gild", components: parts })).toEqual([]);
    });

    it.each([
      "foundryParts",
      "craftParts",
      "marketBlueprint",
      "needsResources",
      "relics",
      "platinum",
    ] as const)("keeps the shortfall for a %s plan", (access) => {
      expect(
        roadmapResourcesShort({ access, components: parts }).map(({ count }) => count),
      ).toEqual([6]);
    });
  });
});

describe("tradable resources in the platinum estimate", () => {
  const HECIPHRON = "/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem";
  const CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";
  const gems = {
    name: "Purified Heciphron",
    uniqueName: HECIPHRON,
    itemCount: 10,
    ownedCount: 0,
    resource: true,
  };
  const cells = {
    name: "Orokin Cell",
    uniqueName: CELL,
    itemCount: 5,
    ownedCount: 0,
    resource: true,
  };
  // Priced names return their price. `listed` names are market-listed with no cached
  // price (null); anything else is not sold on the market at all.
  const price =
    (prices: Record<string, number>, listed: string[] = []) =>
    (component: { name: string }): MasteryComponentPrice =>
      prices[component.name] ?? (listed.includes(component.name) ? null : "unlisted");

  it("prices missing market-listed gems at price times count", () => {
    const components = [{ name: "Blueprint", owned: true }, gems];
    expect(estimateMasteryPurchaseCost(null, components, price({ "Purified Heciphron": 12 }))).toBe(
      120,
    );
    // The set price never covers gems, so it cannot cap a gem-only shortfall.
    expect(estimateMasteryPurchaseCost(90, components, price({ "Purified Heciphron": 12 }))).toBe(
      120,
    );
  });

  it("caps only the parts by the set price and adds the gems on top", () => {
    const twoGems = { ...gems, itemCount: 2 };
    expect(
      estimateMasteryPurchaseCost(
        25,
        [{ name: "Blade", owned: false }, twoGems],
        price({ Blade: 30, "Purified Heciphron": 10 }),
      ),
    ).toBe(45);
    // A set price above the parts leaves the parts total in place.
    expect(
      estimateMasteryPurchaseCost(
        50,
        [{ name: "Blade", owned: false }, twoGems],
        price({ Blade: 30, "Purified Heciphron": 10 }),
      ),
    ).toBe(50);
  });

  it("adds the gems to a missing priced part", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Blade", owned: false }, gems],
        price({ Blade: 9, "Purified Heciphron": 12 }),
      ),
    ).toBe(129);
  });

  it("leaves unpriced Orokin Cells out beside a priced part", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Blade", owned: false }, cells],
        price({ Blade: 9 }),
      ),
    ).toBe(9);
  });

  it("still gives no estimate for an unpriced part, whatever the gems cost", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Blade", owned: false }, gems],
        price({ "Purified Heciphron": 12 }),
      ),
    ).toBeNull();
  });

  it("prices only the gems when the cells beside them are not market-listed", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Blueprint", owned: true }, gems, cells],
        price({ "Purified Heciphron": 12 }),
      ),
    ).toBe(120);
  });

  it("gives no estimate when only unlisted resources are missing", () => {
    expect(
      estimateMasteryPurchaseCost(null, [{ name: "Blueprint", owned: true }, cells], price({})),
    ).toBeNull();
  });

  // Arum Spinosa: a Rivet and cut gems. The Rivet price alone would pass for the whole cost.
  it("gives no estimate for a priced part plus a listed gem with no cached price", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Rivet", owned: false }, gems],
        price({ Rivet: 9 }, ["Purified Heciphron"]),
      ),
    ).toBeNull();
  });

  it("gives no estimate when only a listed gem is missing and its price is unknown", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Blueprint", owned: true }, gems],
        price({}, ["Purified Heciphron"]),
      ),
    ).toBeNull();
  });

  it("sums a priced part and a priced gem", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Rivet", owned: false }, gems],
        price({ Rivet: 9, "Purified Heciphron": 12 }, ["Purified Heciphron"]),
      ),
    ).toBe(129);
  });

  it("prices a part and leaves unlisted Orokin Cells out beside it", () => {
    expect(
      estimateMasteryPurchaseCost(
        null,
        [{ name: "Rivet", owned: false }, cells],
        price({ Rivet: 9 }),
      ),
    ).toBe(9);
  });

  it("keeps a resource-only item in Easy and also lists it under platinum when priced", () => {
    const parts = [{ name: "Blueprint", uniqueName: "/Bp", owned: true }, gems];
    const roadmap = buildMasteryRoadmap([
      item({ name: "Vitrica", estimatedCost: 120, components: parts }),
      item({ name: "Unpriced", estimatedCost: null, components: parts }),
    ]);

    expect(roadmap.easy.map((entry) => [entry.name, entry.access])).toEqual([
      ["Unpriced", "needsResources"],
      ["Vitrica", "needsResources"],
    ]);
    expect(roadmap.platinum.map((entry) => entry.name)).toEqual(["Vitrica"]);
  });

  it("does not add a platinum entry for other Easy accesses", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Mag", foundryState: "buildable", estimatedCost: 40 }),
    ]);

    expect(roadmap.easy.map((entry) => entry.access)).toEqual(["buildable"]);
    expect(roadmap.platinum).toEqual([]);
  });
});

describe("items short only on resources", () => {
  const ALLOY = "/Lotus/Types/Items/Gems/Eidolon/UncommonOreAAlloyAItem";
  const bp = { name: "Blueprint", uniqueName: "/Bp", owned: true };
  const alloy: ComponentInfo = {
    name: "Fersteel Alloy",
    uniqueName: ALLOY,
    itemCount: 15,
    ownedCount: 0,
    resource: true,
  };

  it("is needsResources only while every part is in hand", () => {
    const missingPart = { name: "Barrel", uniqueName: "/Barrel", owned: false };
    const access = (components: ComponentInfo[]) =>
      buildMasteryRoadmap([item({ name: "Quartakk", components })]).easy.map((e) => e.access);

    expect(access([bp, alloy])).toEqual(["needsResources"]);
    expect(access([missingPart, alloy])).toEqual([]);
  });

  it("keeps the shortfall line beside the item", () => {
    const roadmap = buildMasteryRoadmap([item({ name: "Quartakk", components: [bp, alloy] })]);

    expect(roadmapResourcesShort(roadmap.easy[0]).map(({ count }) => count)).toEqual([15]);
  });

  it("lists the item in platinum once it has a priced estimate", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Quartakk", estimatedCost: 50, components: [bp, alloy] }),
    ]);

    expect(roadmap.easy.map((entry) => entry.access)).toEqual(["needsResources"]);
    expect(roadmap.platinum.map((entry) => entry.name)).toEqual(["Quartakk"]);
  });

  it("keeps the item out of platinum while its resources are unpriced", () => {
    const roadmap = buildMasteryRoadmap([
      item({ name: "Quartakk", estimatedCost: null, components: [bp, alloy] }),
    ]);

    expect(roadmap.platinum).toEqual([]);
  });
});

describe("Easy order for a Market blueprint short on resources", () => {
  const neurodes: ComponentInfo = {
    name: "Neurodes",
    uniqueName: "/Lotus/Types/Items/MiscItems/Neurode",
    itemCount: 3,
    ownedCount: 1,
    resource: true,
  };
  const blueprint = (owned: boolean): ComponentInfo => ({
    name: "Blueprint",
    uniqueName: "/Bp",
    owned,
  });
  const amphis = (blueprintOwned: boolean) =>
    item({
      name: "Amphis",
      marketBuyable: true,
      components: [blueprint(blueprintOwned), neurodes],
    });
  const order = (items: MasteryRoadmapSourceItem[]) =>
    buildMasteryRoadmap(items).easy.map((entry) => entry.name);

  it("ranks an item still missing its blueprint after one that only needs the same resources", () => {
    const boltor = item({ name: "Boltor", components: [blueprint(true), neurodes] });

    expect(order([amphis(false), boltor])).toEqual(["Boltor", "Amphis"]);
    // The label and the resource line stay on the market card.
    const entry = buildMasteryRoadmap([amphis(false)]).easy[0];
    expect(entry.access).toBe("marketBlueprint");
    expect(roadmapResourcesShort(entry).map(({ count }) => count)).toEqual([2]);
  });

  it("keeps a Market blueprint item with no resource shortfall ahead of needsResources", () => {
    const rhino = item({
      name: "Rhino",
      marketBuyable: true,
      components: [blueprint(false)],
    });
    const boltor = item({ name: "Boltor", components: [blueprint(true), neurodes] });

    expect(order([boltor, rhino])).toEqual(["Rhino", "Boltor"]);
  });

  it.each([
    ["a Market blueprint item with no shortfall", { masteryXpRemaining: 3_000 }, true],
    ["a needsResources item with more XP", { masteryXpRemaining: 9_000 }, false],
    ["a needsResources item with less XP", { masteryXpRemaining: 1_000 }, false],
  ])("never lowers its rank by owning the blueprint, against %s", (_label, xp, otherIsMarket) => {
    const other = otherIsMarket
      ? item({ name: "Other", marketBuyable: true, components: [blueprint(false)], ...xp })
      : item({ name: "Other", components: [blueprint(true), neurodes], ...xp });
    const place = (owned: boolean) => order([amphis(owned), other]).indexOf("Amphis");

    expect(place(true)).toBeLessThanOrEqual(place(false));
  });
});

describe("Foundry units for a pending component", () => {
  // Vitrica needs 10 Purified Heciphron; one Foundry batch of it yields 10.
  const HECIPHRON = "/Lotus/Types/Items/Gems/Deimos/DeimosUncommonGemACutItem";
  const HECIPHRON_BP = "/Lotus/Types/Recipes/Components/PurifiedHeciphronBlueprint";
  const batch = (
    productUniqueName: string | null = HECIPHRON,
    uniqueName: string | null = null,
  ) => ({
    productUniqueName,
    uniqueName,
  });
  const recipeDb = (num?: number): Record<string, ItemDbEntry> => ({
    [HECIPHRON]: {
      name: "Purified Heciphron",
      recipe: { buildPrice: 0, buildTime: 0, ...(num == null ? {} : { num }), ingredients: [] },
    } as unknown as ItemDbEntry,
  });
  const gems = (buildingUnits: number | null): ComponentInfo => ({
    name: "Purified Heciphron",
    uniqueName: HECIPHRON,
    itemCount: 10,
    ownedCount: 0,
    resource: true,
    ...(buildingUnits == null ? {} : { building: true, buildingUnits }),
  });
  // The view's wiring: units index, then the per-component sum.
  const unitsFor = (
    building: Array<{ productUniqueName: string | null; uniqueName: string | null }>,
    db: Record<string, ItemDbEntry>,
    uniqueName = HECIPHRON,
  ) => {
    const units = foundryUnitsByProduct(building, db);
    return componentBuildingUnits(uniqueName, units, units);
  };
  const shortCount = (buildingUnits: number | null) =>
    roadmapResourcesShort({ access: "platinum", components: [gems(buildingUnits)] }).map(
      ({ count }) => count,
    );

  it("clears the shortfall with one pending ten-unit batch", () => {
    const units = unitsFor([batch()], recipeDb(10));

    expect(units).toBe(10);
    expect(shortCount(units)).toEqual([]);
  });

  it("leaves the remainder when the pending batch is smaller than the need", () => {
    const units = unitsFor([batch()], recipeDb(4));

    expect(units).toBe(4);
    expect(shortCount(units)).toEqual([6]);
  });

  it("adds up two pending entries for the same product", () => {
    const units = unitsFor([batch(), batch()], recipeDb(4));

    expect(units).toBe(8);
    expect(shortCount(units)).toEqual([2]);
  });

  it("counts one per entry when the product has no recipe output count", () => {
    expect(unitsFor([batch(), batch()], recipeDb())).toBe(2);
    expect(unitsFor([batch()], {})).toBe(1);
    expect(unitsFor([batch()], recipeDb(0))).toBe(1);
  });

  it("reads the output count from the blueprint when the product has none", () => {
    const db = {
      [HECIPHRON_BP]: { name: "Blueprint", recipe: { num: 5 } } as unknown as ItemDbEntry,
    };

    expect(unitsFor([batch(HECIPHRON, HECIPHRON_BP)], db)).toBe(5);
  });

  it("ignores a pending entry without a product", () => {
    expect(unitsFor([batch(null)], recipeDb(10))).toBeNull();
  });

  it("matches a Component part against a Blueprint product and the reverse", () => {
    const COMPONENT = "/Lotus/Types/Recipes/WarframeRecipes/NekrosChassisComponent";
    const BLUEPRINT = "/Lotus/Types/Recipes/WarframeRecipes/NekrosChassisBlueprint";

    expect(unitsFor([batch(BLUEPRINT)], {}, COMPONENT)).toBe(1);
    expect(unitsFor([batch(COMPONENT)], {}, BLUEPRINT)).toBe(1);
    expect(unitsFor([batch(BLUEPRINT)], {}, "/Lotus/Types/Recipes/Other")).toBeNull();
  });

  it("sums both aliases when the Component and the Blueprint are each pending", () => {
    const COMPONENT = "/Lotus/Types/Recipes/WarframeRecipes/NekrosChassisComponent";
    const BLUEPRINT = "/Lotus/Types/Recipes/WarframeRecipes/NekrosChassisBlueprint";

    expect(unitsFor([batch(BLUEPRINT), batch(COMPONENT)], {}, COMPONENT)).toBe(2);
  });
});
