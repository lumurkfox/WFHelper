import { describe, expect, it } from "vitest";
import type { SyndicateKind } from "../../../../config/shared/syndicateTypes.js";
import type {
  SyndicateOffering,
  SyndicateVendor,
  SyndicateWikiEntry,
} from "../../../../config/shared/syndicateWikiTypes.js";
import { SYNDICATE_RANKS } from "../../../../src/data/syndicateRanks.js";
import {
  alignmentOf,
  cadenceLabel,
  dailyCapInfo,
  detailSections,
  earningKey,
  filterOfferings,
  groupOfferingsByRank,
  isOwned,
  isRankReached,
  offeringTypeCounts,
  ownedCount,
  paidCostParts,
  paidCostText,
  groupRanks,
  rankLadder,
  tradeInRows,
  tradeInTotal,
  vendorCurrencies,
  vendorCycleCount,
  vendorGroupTiming,
  vendorLiveNow,
  vendorLiveStock,
  vendorRotates,
  vendorsFor,
} from "../../../../src/lib/syndicates/detail.js";
import { buildSyndicateCard } from "../../../../src/lib/syndicates/overview.js";
import { planSteps } from "../../../../src/lib/syndicates/rankup.js";

const midnight = Date.UTC(2026, 11, 12);
const now = midnight + 3600000;
const icon = { iconUrl: null, iconFallbackUrl: null };
const mod: SyndicateOffering = {
  ...icon,
  itemType: "/Lotus/Mod",
  storeItem: "/Lotus/StoreItems/Mod",
  name: "Sample Mod",
  category: "mods",
  standingCost: 100,
  creditsCost: 0,
  requiredRank: 2,
};
const free: SyndicateOffering = {
  ...mod,
  itemType: "/Lotus/Tag",
  name: "Tag",
  category: "resources",
  requiredRank: null,
};
const first = { ...mod, name: "Another mod", requiredRank: 1 };
const items = [mod, free, first];
const library: SyndicateWikiEntry = {
  tag: "LibrarySyndicate",
  name: "Simaris",
  kind: "rankless",
  description: null,
  wikiPage: "Simaris",
  community: false,
  colour: null,
  backgroundColour: null,
  iconPath: null,
  dailyBin: null,
  dailyField: "DailyAffiliationLibrary",
  tradeIns: [],
  tradeInsCappedByDailyLimit: false,
  offerings: items,
  ranks: [],
};
const kahl: SyndicateWikiEntry = {
  ...library,
  tag: "KahlSyndicate",
  kind: "milestone",
  dailyField: null,
  offerings: [],
};
const vendor: SyndicateVendor = {
  id: "a",
  name: "Chipper",
  live: false,
  syndicateTag: kahl.tag,
  groups: [],
};
const vendors = [
  vendor,
  { ...vendor, id: "b", syndicateTag: null },
  { ...vendor, id: "c", name: "Other" },
];

it("uses sourced earning instructions and falls back to the syndicate kind", () => {
  expect(earningKey(library)).toBe("syndicates.earn.LibrarySyndicate");
  expect(earningKey(kahl)).toBe("syndicates.earn.KahlSyndicate");
  expect(earningKey({ tag: "HighMoonSyndicate", kind: "openWorld" })).toBe(
    "syndicates.earn.kind.openWorld",
  );
  expect(earningKey({ tag: "RedVeilSyndicate", kind: "aligned" })).toBe(
    "syndicates.earn.kind.aligned",
  );
});

it("keeps the rankless explainer, hides empty offerings and matches only linked manifests", () => {
  expect(detailSections(library, vendors)).toEqual(["overview", "ranks", "offerings"]);
  expect(detailSections(kahl, vendors)).toEqual(["overview", "ranks", "vendor"]);
  expect(detailSections(kahl, [])).toEqual(["overview", "ranks"]);
  expect(vendorsFor({ vendors }, kahl.tag)).toEqual([vendor, vendors[2]]);
  expect(vendorsFor({ vendors }, library.tag)).toEqual([]);
});

describe("offerings", () => {
  const filters = {
    query: " ",
    rank: "all",
    type: "all",
    hideOwned: false,
    isOwned: (item: SyndicateOffering) => item === mod,
  } as const;
  const ranks = [1, 2].map((level) => ({
    level,
    title: "TRUSTED",
    minStanding: null,
    maxStanding: null,
    perks: null,
    sigilUrl: null,
    sigilFallbackUrl: null,
  }));
  it("combines name, category, exact rank and ownership filters", () => {
    expect(filterOfferings(items, filters)).toEqual(items);
    expect(
      filterOfferings(items, { ...filters, query: " MOd ", type: "mods", hideOwned: true }),
    ).toEqual([first]);
    expect(filterOfferings(items, { ...filters, type: "resources" })).toEqual([free]);
    expect(filterOfferings(items, { ...filters, rank: 2 })).toEqual([mod]);
    expect(filterOfferings(items, { ...filters, rank: null })).toEqual([free]);
    expect(filterOfferings(items, { ...filters, rank: 0 })).toEqual([]);
    expect(filterOfferings(items, { ...filters, query: "missing" })).toEqual([]);
    expect(offeringTypeCounts(items)).toEqual({ mods: 2, resources: 1 });
    expect(offeringTypeCounts([])).toEqual({});
  });
  it("starts with unrestricted items and dims only unmet ranks", () => {
    expect(groupOfferingsByRank(items, ranks, 1)).toEqual([
      { rank: null, title: null, locked: false, items: [free] },
      { rank: 1, title: "Trusted", locked: false, items: [first] },
      { rank: 2, title: "Trusted", locked: true, items: [mod] },
    ]);
    expect(groupOfferingsByRank(items, ranks, -2).map((g) => g.locked)).toEqual([
      false,
      true,
      true,
    ]);
    for (const rank of [null, 5])
      expect(groupOfferingsByRank(items, ranks, rank).every((g) => !g.locked)).toBe(true);
    expect(groupOfferingsByRank([], ranks, null)).toEqual([]);
  });
  it.each<SyndicateKind>(["normal", "openWorld", "other"])(
    "unlocks the last %s offering at max rank",
    (kind) => {
      const meta = SYNDICATE_RANKS.find((row) => row.kind === kind)!;
      const max = Math.max(...meta.titles.map((rank) => rank.level));
      const ladder = meta.titles.map((title) => ({
        ...ranks[0],
        level: title.level,
        title: title.name,
      }));
      const offers = [{ ...mod, requiredRank: max }];
      expect(groupOfferingsByRank(offers, ladder, max)[0].locked).toBe(false);
      expect(groupOfferingsByRank(offers, ladder, max - 1)[0].locked).toBe(true);
    },
  );
  it("keeps Simaris in one unheaded group in catalogue order", () => {
    expect(groupOfferingsByRank(items, library.ranks, 0)).toEqual([
      { rank: null, title: null, locked: false, items },
    ]);
  });
});

describe("ownership and trade-ins", () => {
  const inv = {
    MiscItems: [
      { ItemType: free.itemType, ItemCount: 3 },
      { ItemType: free.itemType, ItemCount: 2 },
    ],
    Recipes: [{ ItemType: "bp", ItemCount: 2 }],
    Upgrades: [{ ItemType: mod.itemType }],
    RawUpgrades: [{ ItemType: mod.itemType, ItemCount: 3 }],
    LongGuns: [{ ItemType: "gear", ItemCount: 7 }, { ItemType: "gear" }],
    FlavourItems: [{ ItemType: "skin" }, { ItemType: "empty", Count: 0 }],
    Arcanes: [{ ItemType: "arcane", Count: 2 }],
    LevelKeys: [{ ItemType: "key" }],
  };
  it("counts stacks and individual copies by inventory path", () => {
    expect(ownedCount(null, mod.itemType)).toBe(0);
    expect(isOwned(null, mod)).toBe(false);
    expect(isOwned(inv, mod)).toBe(true);
    expect(isOwned(inv, { ...mod, itemType: "missing" })).toBe(false);
    expect(ownedCount(inv, mod.storeItem)).toBe(4);
    expect(ownedCount(inv, "bp")).toBe(2);
    expect(ownedCount(inv, "gear")).toBe(2);
    expect(ownedCount(inv, "skin")).toBe(1);
    expect(ownedCount(inv, "empty")).toBe(0);
    expect(ownedCount(inv, "arcane")).toBe(2);
    expect(ownedCount(inv, "key")).toBe(1);
  });
  it("distinguishes unknown trade-in worth from zero", () => {
    const trades = [
      { ...icon, itemType: free.itemType, name: "Tag", standing: 100 },
      { ...icon, itemType: "other", name: "Other", standing: 25 },
    ];
    const rows = tradeInRows(trades, {
      MiscItems: [...inv.MiscItems, { ItemType: "other", ItemCount: 2 }],
    });
    expect(rows[0]).toEqual({ ...trades[0], owned: 5, worth: 500 });
    expect(tradeInTotal(rows)).toBe(550);
    expect(tradeInTotal(tradeInRows(trades, {}))).toBe(0);
    expect(tradeInRows(trades, null)[0]).toMatchObject({ owned: null, worth: null });
    expect(tradeInTotal(tradeInRows(trades, null))).toBeNull();
    expect(tradeInTotal([])).toBeNull();
  });
});

it("uses today's shared or individual allowance even before joining", () => {
  const aligned: SyndicateWikiEntry = {
    ...library,
    kind: "aligned",
    tag: "NewLokaSyndicate",
    dailyField: "DailyAffiliation",
  };
  const inv = { PlayerLevel: 15, DailyAffiliation: 0, DailyAffiliationLibrary: 600 };
  const resetAt = Date.UTC(2026, 11, 13);
  expect(dailyCapInfo(aligned, inv, midnight, midnight)).toEqual({
    shared: true,
    cap: 23500,
    remaining: 0,
    resetAt,
  });
  expect(dailyCapInfo(library, inv, now, now)).toEqual({
    shared: false,
    cap: 23500,
    remaining: 600,
    resetAt,
  });
  for (const entry of [library, aligned]) {
    expect(dailyCapInfo(entry, inv, now, midnight - 1)?.remaining).toBe(23500);
    expect(dailyCapInfo(entry, inv, now, null)?.remaining).toBe(23500);
  }
  expect(dailyCapInfo(library, null, now)).toEqual({
    shared: false,
    cap: null,
    remaining: null,
    resetAt,
  });
  expect(dailyCapInfo(kahl, inv, now)).toBeNull();
});

it("exposes the inventory reward through the existing Simaris card", () => {
  const inv = {
    Affiliations: [{ Tag: library.tag }],
    LibraryAvailableDailyTaskInfo: {
      EnemyTypes: ["ChargerAvatar"],
      ScansRequired: 4,
      RewardStanding: 7500,
    },
  };
  expect(buildSyndicateCard(library, inv, now, { mtime: now })).toMatchObject({
    target: { rewardStanding: 7500 },
  });
});

it("merges same-name manifests within a syndicate by cadence in source order", () => {
  const yonta = { ...vendor, name: "Archimedean Yonta", syndicateTag: "ZarimanSyndicate" };
  const price = { ...icon, itemType: "a", name: "A", count: 1 };
  const item = { ...mod, quantity: 1, purchaseLimit: null, prices: [price] };
  const weekly = {
    id: "pool",
    cadence: { kind: "rotating", periodHours: 168, anchor: "2026-12-14T00:00:00Z" } as const,
    offeredPerCycle: null,
    items: [item],
  };
  const rotating = {
    ...weekly,
    cadence: { kind: "rotating", periodHours: 8, anchor: null } as const,
    items: [{ ...item, prices: [price, { ...price, itemType: "b", name: "B" }] }],
  };
  const fixed = {
    ...weekly,
    id: "always",
    cadence: { kind: "static" } as const,
    offeredPerCycle: 1,
  };
  const manifests = [
    { ...yonta, groups: [weekly, fixed] },
    { ...yonta, id: "b", groups: [rotating, fixed] },
    { ...yonta, id: "c", syndicateTag: library.tag, groups: [weekly] },
  ];
  const blocks = vendorsFor({ vendors: manifests }, yonta.syndicateTag);
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  expect(block.groups.map((group) => group.cadence)).toEqual([
    weekly.cadence,
    fixed.cadence,
    rotating.cadence,
  ]);
  expect(new Set(block.groups.map((group) => group.key)).size).toBe(3);
  expect(block.groups.map((group) => group.items.length)).toEqual([1, 2, 1]);
  expect(block.groups[1].offeredPerCycle).toBe(2);
  expect(fixed.offeredPerCycle).toBe(1);
  expect(fixed.items).toHaveLength(1);
  expect(vendorCurrencies(block).map((currency) => currency.name)).toEqual(["A", "B"]);
});

it("lists each currency once across groups and reads its inventory balance", () => {
  const stock = { ...icon, itemType: "/Lotus/Stock", name: "Stock", count: 10 };
  const token = { ...stock, itemType: "/Lotus/Token", name: "Token" };
  const item = { ...mod, quantity: 1, purchaseLimit: null, prices: [stock, token] };
  const group = {
    id: "a",
    cadence: { kind: "static" } as const,
    offeredPerCycle: null,
    items: [item],
  };
  const currencies = vendorCurrencies({
    ...vendor,
    groups: [group, { ...group, id: "b", items: [{ ...item, prices: [{ ...stock, count: 20 }] }] }],
  });
  expect(currencies.map((price) => price.name)).toEqual(["Stock", "Token"]);
  const inventory = { MiscItems: [{ ItemType: stock.itemType, ItemCount: 70 }] };
  expect(currencies.map((price) => ownedCount(inventory, price.itemType))).toEqual([70, 0]);
});

it("shows a cycle count only when a rotating group offers part of its pool", () => {
  const item = { ...mod, quantity: 1, purchaseLimit: null, prices: [] };
  const group = {
    id: "pool",
    cadence: { kind: "rotating", periodHours: 8, anchor: null } as const,
    offeredPerCycle: 1,
    items: [item, { ...item, itemType: free.itemType }],
  };
  expect(vendorCycleCount(group)).toBe(1);
  expect(vendorCycleCount({ ...group, cadence: { kind: "static" } })).toBeNull();
  for (const offeredPerCycle of [null, 2, 3]) {
    expect(vendorCycleCount({ ...group, offeredPerCycle })).toBeNull();
  }
});

it("flags a vendor as a full list only when some of its stock rotates", () => {
  const rotating = { cadence: { kind: "rotating", periodHours: 8, anchor: null } } as const;
  const fixed = { cadence: { kind: "static" } } as const;
  const group = { id: "g", offeredPerCycle: null, items: [] };
  expect(vendorRotates({ groups: [{ ...group, ...fixed }] })).toBe(false);
  expect(vendorRotates({ groups: [] })).toBe(false);
  expect(
    vendorRotates({
      groups: [
        { ...group, ...fixed },
        { ...group, ...rotating },
      ],
    }),
  ).toBe(true);
});

it("distinguishes static, unanchored, and strictly future weekly rotations", () => {
  const fixed = { kind: "static" } as const;
  expect(vendorGroupTiming(fixed, now)).toEqual(fixed);
  expect(cadenceLabel(fixed)).toEqual(fixed);
  for (const periodHours of [8, 24, 168]) {
    const cadence = { kind: "rotating", periodHours, anchor: null } as const;
    expect(vendorGroupTiming(cadence, now)).toEqual({
      kind: "rotating",
      periodHours,
      cycle: null,
      nextAt: null,
    });
    expect(cadenceLabel(cadence)).toEqual(
      periodHours === 24 ? { kind: "daily" } : { kind: "hours", periodHours },
    );
  }
  const weekly = { kind: "rotating", periodHours: 168, anchor: "2026-12-14T00:00:00Z" } as const;
  expect(cadenceLabel(weekly)).toEqual({ kind: "weekly" });
  expect(cadenceLabel({ ...weekly, anchor: "2026-12-14T08:00:00Z" }).kind).toBe("hours");
  expect(vendorGroupTiming(weekly, Date.parse(weekly.anchor) - 1)).toMatchObject({
    cycle: -1,
    nextAt: Date.parse(weekly.anchor),
  });
  expect(cadenceLabel({ ...weekly, anchor: "2026-12-15T00:00:00Z" })).toEqual({
    kind: "hours",
    periodHours: 168,
  });
  expect(vendorGroupTiming(weekly, Date.parse(weekly.anchor))).toEqual({
    kind: "rotating",
    periodHours: 168,
    cycle: 0,
    nextAt: Date.UTC(2026, 11, 21),
  });
});

it("maps the six daily affiliation tags to their allied, opposed and enemy tags", () => {
  const aligned = SYNDICATE_RANKS.filter((row) => row.dailyField === "DailyAffiliation").map(
    (row) => row.tag,
  );
  const relationships = [
    ["SteelMeridian", "RedVeil", "NewLoka", "Perrin"],
    ["Arbiters", "CephalonSuda", "Perrin", "RedVeil"],
    ["CephalonSuda", "Arbiters", "RedVeil", "NewLoka"],
    ["Perrin", "NewLoka", "Arbiters", "SteelMeridian"],
    ["RedVeil", "SteelMeridian", "CephalonSuda", "Arbiters"],
    ["NewLoka", "Perrin", "SteelMeridian", "CephalonSuda"],
  ];
  expect(aligned).toHaveLength(6);
  for (const [tag, allied, opposed, enemy] of relationships) {
    expect(aligned).toContain(tag + "Syndicate");
    expect(alignmentOf(tag + "Syndicate")).toEqual({
      allied: allied + "Syndicate",
      opposed: opposed + "Syndicate",
      enemy: enemy + "Syndicate",
    });
  }
  expect(alignmentOf(library.tag)).toBeNull();
  expect(alignmentOf("constructor")).toBeNull();
});

describe("rank ladder", () => {
  const meta = SYNDICATE_RANKS.find((row) => row.tag === "ArbitersSyndicate")!;
  const aligned: SyndicateWikiEntry = {
    ...library,
    kind: "aligned",
    tag: meta.tag,
    ranks: meta.titles.map(({ level, name, minStanding, maxStanding }) => ({
      level,
      title: name,
      minStanding,
      maxStanding,
      perks: null,
      sigilUrl: null,
      sigilFallbackUrl: null,
    })),
  };
  it.each([
    { current: 3, reached: [0, 1, 2, 3] },
    { current: 0, reached: [0] },
    { current: -1, reached: [] },
    { current: null, reached: [] },
  ])("marks $reached as reached at player rank $current", ({ current, reached }) => {
    const levels = rankLadder(aligned, meta, null, undefined).map((row) => row.rank.level);
    expect(levels.filter((level) => isRankReached(level, current))).toEqual(reached);
  });
  it.each([null, -2, -1, 0, 3])("groups an unordered ladder at player rank %s", (current) => {
    const entry = { ...aligned, ranks: [...aligned.ranks].reverse() };
    const rows = rankLadder(entry, meta, null, undefined);
    const { ladder, negative, negativeOpen } = groupRanks(rows, current);
    expect(ladder.map(({ rank }) => rank.level)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(negative.map(({ rank }) => rank.level)).toEqual([-2, -1]);
    expect(negativeOpen).toBe(current === -2 || current === -1);
  });
  it("shows band widths and initiation costs in wiki mode", () => {
    const rows = rankLadder(aligned, meta, null, 3);
    expect(rows.map((row) => row.rank.level)).toEqual([-2, -1, 0, 1, 2, 3, 4, 5]);
    expect(rows.map((row) => row.threshold)).toEqual([
      -44000,
      -22000,
      null,
      5000,
      22000,
      44000,
      70000,
      99000,
    ]);
    expect(rows[3].step?.initiation).toBe(true);
    expect(rows.some((row) => row.planned || row.targetable)).toBe(false);
  });
  it.each([null, -2, -1, 0, 3])("shows Neutral's cost only below rank 0 (rank %s)", (level) => {
    const inv = level === null ? null : { Affiliations: [{ Tag: meta.tag, Title: level }] };
    const neutral = rankLadder(aligned, meta, inv, undefined).find((row) => row.rank.level === 0);
    expect(neutral).toBeDefined();
    if (level !== null && level < 0) {
      const sacrifice = meta.titles.find((title) => title.level === -1)!.sacrifice!;
      expect(neutral?.step).toMatchObject({ credits: sacrifice.credits, items: sacrifice.items });
    } else {
      expect(neutral?.step).toBeUndefined();
    }
  });
  it("marks selected recovery steps through Neutral without charging initiation again", () => {
    const inv = { Affiliations: [{ Tag: meta.tag, Title: -2, Standing: -71000, Initiated: true }] };
    const rows = rankLadder(aligned, meta, inv, 2);
    expect(rows.filter((row) => row.planned).map((row) => row.rank.level)).toEqual([-1, 0, 1, 2]);
    expect(rows.filter((row) => row.targetable).map((row) => row.rank.level)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(rows.find(({ rank }) => rank.level === 1)?.step?.initiation).toBe(false);
  });
  it.each([0, 200])(
    "includes initiation in reached rank 1 with %s extra Alloy Plate in the sacrifice",
    (extraAlloyPlate) => {
      const [alloyPlate] = meta.initiation!.items;
      const pricedMeta = {
        ...meta,
        titles: meta.titles.map((title) =>
          title.level === 1 && title.sacrifice && extraAlloyPlate > 0
            ? {
                ...title,
                sacrifice: {
                  ...title.sacrifice,
                  items: [...title.sacrifice.items, { ...alloyPlate, count: extraAlloyPlate }],
                },
              }
            : title,
        ),
      };
      const inv = {
        Affiliations: [{ Tag: meta.tag, Title: 3, Standing: 80_000, Initiated: true }],
      };
      const rows = rankLadder(aligned, pricedMeta, inv, 5);
      expect(rows.find(({ rank }) => rank.level === 1)?.step).toMatchObject({
        initiation: true,
        credits: 40_000,
        items: [
          { ...alloyPlate, count: 500 + extraAlloyPlate },
          { name: "Gallium", count: 2 },
        ],
      });
      const planned = rows.filter((row) => row.planned);
      expect(planned.map(({ rank }) => rank.level)).toEqual([4, 5]);
      expect(planned.map(({ step }) => step)).toEqual(planSteps(inv, meta, 5));
    },
  );
  it("allows targets before joining and hides them at max rank", () => {
    const first = rankLadder(aligned, meta, {}, undefined);
    expect(first.some((row) => row.planned)).toBe(false);
    expect(first[3].targetable).toBe(true);
    const max = rankLadder(aligned, meta, { Affiliations: [{ Tag: meta.tag, Title: 5 }] }, 5);
    expect(max.some((row) => row.planned || row.targetable)).toBe(false);
  });
  it("keeps the full threshold separate from what the player still needs", () => {
    const cetus = SYNDICATE_RANKS.find((row) => row.tag === "CetusSyndicate")!;
    const entry: SyndicateWikiEntry = {
      ...aligned,
      tag: cetus.tag,
      kind: "openWorld",
      ranks: aligned.ranks.filter((rank) => rank.level > 0),
    };
    const inv = { Affiliations: [{ Tag: cetus.tag, Title: 4, Standing: 200000 }] };
    const rows = rankLadder(entry, cetus, inv, 5);
    const { ladder, negative } = groupRanks(rows, 4);
    expect(ladder.map(({ rank }) => rank.level)).toEqual([1, 2, 3, 4, 5]);
    expect(negative).toEqual([]);
    expect(rows[0].step?.credits).toBeGreaterThan(0);
    expect(rows[4]).toMatchObject({
      threshold: 99000,
      planned: true,
      step: { standingNeeded: 40000 },
    });
  });
  it("omits milestone thresholds and leaves Simaris rankless", () => {
    const milestone = { ...kahl, ranks: [{ ...aligned.ranks[2], minStanding: 0, maxStanding: 1 }] };
    expect(rankLadder(milestone, undefined, {}, undefined)[0]).toMatchObject({
      threshold: null,
      targetable: false,
      step: undefined,
    });
    expect(rankLadder(library, undefined, null, undefined)).toEqual([]);
  });
});

describe("paid rank costs", () => {
  const items = [
    { itemType: "/Salvage", name: "Salvage", count: 1000 },
    { itemType: "/Morphics", name: "Morphics", count: 2 },
  ];

  it("lists the currency first, followed by items in sacrifice order", () => {
    const db = { "/Salvage": { displayName: "Localized Salvage" } };
    expect(paidCostParts({ credits: 40_000, items }, "Credits", db)).toEqual([
      { amount: 40_000, label: "Credits", itemType: null },
      { amount: 1000, label: "Localized Salvage", itemType: "/Salvage" },
      { amount: 2, label: "Morphics", itemType: "/Morphics" },
    ]);
  });

  it("lists only items when the currency cost is zero", () => {
    expect(paidCostParts({ credits: 0, items }, "Credits", {})).toEqual([
      { amount: 1000, label: "Salvage", itemType: "/Salvage" },
      { amount: 2, label: "Morphics", itemType: "/Morphics" },
    ]);
  });

  it("omits paid cost text for a free Ventkids rank", () => {
    expect(paidCostText({ credits: 0, items: [] }, "Credits", {}, "en")).toBeNull();
  });
});

it("splits a live group into on-sale offers and the rest until DE's expiry", () => {
  const item = { ...mod, quantity: 1, purchaseLimit: null, prices: [] };
  const other = { ...item, storeItem: "/Lotus/StoreItems/Other", itemType: "/Lotus/Other" };
  const until = new Date(now + 3600000).toISOString();
  const group = {
    id: "commissions",
    cadence: { kind: "rotating", periodHours: 8, anchor: "2026-12-12T00:00:00.000Z" } as const,
    offeredPerCycle: null,
    items: [item, other],
    live: { until, storeItems: [other.storeItem] },
  };
  expect(vendorLiveStock(group, now)).toEqual({ onSale: [other], rest: [item] });
  expect(vendorLiveNow({ groups: [group] }, now)).toBe(true);
  // Once the rotation ends the bundled view returns until the next answer.
  expect(vendorLiveStock(group, Date.parse(until))).toBeNull();
  expect(vendorLiveNow({ groups: [group] }, Date.parse(until))).toBe(false);
  const { live: _live, ...bundled } = group;
  expect(vendorLiveStock(bundled, now)).toBeNull();
  expect(vendorLiveNow({ groups: [{ ...group, live: { until, storeItems: [] } }] }, now)).toBe(
    false,
  );
});

it("merges live stock of same-schedule manifests and keeps the earlier expiry", () => {
  const item = { ...mod, quantity: 1, purchaseLimit: null, prices: [] };
  const cadence = { kind: "rotating", periodHours: 8, anchor: "2026-12-12T00:00:00.000Z" } as const;
  const early = new Date(now + 1000).toISOString();
  const late = new Date(now + 2000).toISOString();
  const group = (storeItem: string, until?: string) => ({
    id: "commissions",
    cadence,
    offeredPerCycle: null,
    items: [{ ...item, storeItem }],
    ...(until ? { live: { until, storeItems: [storeItem] } } : {}),
  });
  const block = (groups: ReturnType<typeof group>[], live: boolean) =>
    vendorsFor(
      { vendors: groups.map((g, i) => ({ ...vendor, id: String(i), live, groups: [g] })) },
      kahl.tag,
    )[0];
  const both = block([group("/a", late), group("/b", early)], true);
  expect(both.live).toBe(true);
  expect(both.groups[0].live).toEqual({ until: early, storeItems: ["/a", "/b"] });
  const one = block([group("/a"), group("/b", late)], false);
  expect(one.live).toBe(false);
  expect(one.groups[0].live).toEqual({ until: late, storeItems: ["/b"] });
});
