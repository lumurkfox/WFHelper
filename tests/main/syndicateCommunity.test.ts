import { describe, expect, it } from "vitest";

import { withCommunitySyndicates } from "../../src/data/syndicateCommunity.js";
import { SYNDICATE_RANKS } from "../../src/data/syndicateRanks.js";
import generated from "../../src/data/syndicateRanks.json";
import de from "../../src/i18n/de.json";
import en from "../../src/i18n/en.json";
import ko from "../../src/i18n/ko.json";
import zh from "../../src/i18n/zh.json";
import { costCurrency, FORNAX_BIT_ITEM } from "../../src/lib/syndicates/currency.js";
import { planSteps, syndicateStatus } from "../../src/lib/syndicates/rankup.js";
import type { SyndicateMeta } from "../../config/shared/syndicateTypes.js";
import type { RawInventoryData } from "../../src/types/inventory.js";

const FORNAX_TAG = "TauFornaxSyndicate";
const GLAIVE_TAG = "HighMoonSyndicate";
// Hand copy of Affiliations a player posted on Discord on 2026-12-12, showing HighMoonSyndicate exists in live inventories while its Glaive mapping remains inferred.
const reportedAffiliations = {
  Affiliations: [
    {
      Tag: GLAIVE_TAG,
      Standing: 99000,
      Title: 3,
      FreeFavorsEarned: [1, 2, 3],
      FreeFavorsUsed: [1, 2, 3],
    },
    { Tag: FORNAX_TAG, Standing: 112000, Title: 3 },
  ],
} as unknown as RawInventoryData;

function glaive(): SyndicateMeta {
  const meta = SYNDICATE_RANKS.find((entry) => entry.tag === GLAIVE_TAG);
  if (!meta) throw new Error("Cleaving Glaive missing from the rank table");
  return meta;
}

function fornax(): SyndicateMeta {
  const meta = SYNDICATE_RANKS.find((entry) => entry.tag === FORNAX_TAG);
  if (!meta) throw new Error("Fornax Alliance missing from the rank table");
  return meta;
}

describe("community syndicates", () => {
  it("uses a shared Bits totals note across syndicates in every locale", () => {
    const key = "syndicates.totalsIncludesBits";
    expect(en[key]).not.toContain("Fornax");
    expect(de[key]).not.toContain("Fornax");
    expect(ko[key]).not.toContain("포르낙스");
    expect(zh[key]).not.toContain("熔城");
  });

  it("lists the Cleaving Glaive with its own daily pool and Bits costs", () => {
    const meta = glaive();
    expect(meta).toMatchObject({
      name: "Cleaving Glaive",
      wikiPage: "Cleaving Glaive",
      kind: "openWorld",
      dailyBin: "HIGHMOON",
      dailyField: "DailyAffiliationHighmoon",
      costCurrency: "bits",
    });
    expect(meta.titles.map((title) => title.name)).toEqual([
      "Ancient Foe",
      "Distrusted",
      "Tolerated",
      "Sump-Killer",
      "Glaive-Friend",
    ]);
    expect(SYNDICATE_RANKS.filter((entry) => entry.dailyBin === meta.dailyBin)).toEqual([meta]);
    expect(costCurrency(meta).tileKey).toBe("bits");
  });

  it("reads both Tau affiliations as a player reported them", () => {
    expect(syndicateStatus(reportedAffiliations, glaive())).toMatchObject({
      level: 3,
      title: "Tolerated",
      tierStart: 71000,
      tierEnd: 141000,
      standingToNext: 42000,
      dailyRemaining: null,
    });
    expect(syndicateStatus(reportedAffiliations, fornax())).toMatchObject({
      level: 3,
      title: "Headliner",
      standing: 112000,
      tierStart: 71000,
      tierEnd: 141000,
    });
  });

  it("plans both remaining Cleaving Glaive ranks with known costs", () => {
    expect(planSteps(reportedAffiliations, glaive(), 5)).toMatchObject([
      {
        level: 4,
        title: "Sump-Killer",
        credits: 100000,
        costUnknown: false,
        items: [
          { name: "Mantodea Imperatrix", count: 2 },
          { name: "Apexis Gouger", count: 2 },
          { name: "Vespidae Lashalus", count: 1 },
          { name: "Distilled Lashali", count: 50 },
        ],
      },
      {
        level: 5,
        title: "Glaive-Friend",
        credits: 200000,
        costUnknown: false,
        items: [
          { name: "Coleoptera Lashalus", count: 1 },
          { name: "Coprophage Feaster", count: 1 },
          { name: "Blattodea Skitter", count: 1 },
          { name: "Mantodea Imperatrix", count: 1 },
          { name: "Apexis Gouger", count: 1 },
          { name: "Vespidae Lashalus", count: 1 },
          { name: "Distilled Lashali", count: 75 },
        ],
      },
    ]);
  });

  it("lists the Fornax Alliance while DE's export lacks it", () => {
    const meta = fornax();
    expect(meta.name).toBe("Fornax Alliance");
    expect(meta.kind).toBe("openWorld");
    expect(meta.titles.map((title) => title.name)).toEqual([
      "Curiosity",
      "Feature",
      "Headliner",
      "Celebrity",
      "Blockbuster",
    ]);
  });

  it("gives the Fornax Alliance its own daily pool", () => {
    const bins = SYNDICATE_RANKS.filter((meta) => meta.tag !== FORNAX_TAG).map(
      (meta) => meta.dailyBin,
    );
    expect(bins).not.toContain(fornax().dailyBin);
  });

  it("drops a community entry once the generated table carries its tag", () => {
    const official: SyndicateMeta = { ...fornax(), name: "Official Fornax" };
    const merged = withCommunitySyndicates([official]);
    expect(merged.filter((meta) => meta.tag === FORNAX_TAG)).toEqual([official]);
  });

  it("keeps every generated entry, in order, ahead of the community ones", () => {
    const merged = withCommunitySyndicates(SYNDICATE_RANKS.slice(0, 3), []);
    expect(merged.map((meta) => meta.tag)).toEqual(
      SYNDICATE_RANKS.slice(0, 3).map((meta) => meta.tag),
    );
  });

  it("reads a Fornax standing the way the game shows it", () => {
    // The game showed this player 28,500 / 44,000 into rank 2 with the daily
    // pool spent: 27,000 to reach rank 2, plus 28,500 since.
    const inventory = {
      Affiliations: [{ Tag: FORNAX_TAG, Title: 2, Standing: 55500 }],
      DailyAffiliationTaufornax: 0,
    } as unknown as RawInventoryData;

    const status = syndicateStatus(inventory, fornax());
    expect(status).toMatchObject({
      level: 2,
      title: "Feature",
      nextLevel: 3,
      standingToNext: 15500,
      tierStart: 27000,
      tierEnd: 71000,
      dailyRemaining: 0,
    });
    expect(status.tierEnd - status.tierStart).toBe(44000);
    expect(status.standing - status.tierStart).toBe(28500);
    const [step] = planSteps(inventory, fornax(), 3);
    expect(step).toMatchObject({ level: 3, title: "Headliner", standingNeeded: 15500 });
    expect(step?.credits).toBe(50000);
    expect(step?.items.map((entry) => entry.name)).toContain("Fornax Alliance Queen Card");
  });

  it("flags the placeholder Blockbuster rank", () => {
    const blockbuster = fornax().titles.find((title) => title.level === 5);
    expect(blockbuster).toMatchObject({ name: "Blockbuster", minStanding: 240000 });
    expect(blockbuster?.sacrifice).toBeUndefined();
    expect(blockbuster?.costUnknown).toBe(true);

    const inventory = {
      Affiliations: [{ Tag: FORNAX_TAG, Title: 4, Standing: 150000 }],
    } as unknown as RawInventoryData;
    const steps = planSteps(inventory, fornax(), 5);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      level: 5,
      title: "Blockbuster",
      credits: 0,
      items: [],
      costUnknown: true,
    });
  });

  it("climbs the same cumulative ladder as DE's open-world syndicates", () => {
    // The wiki lists standing per rank; copying those numbers in as totals is
    // how the first Fornax entry went wrong.
    const ladder = (meta: SyndicateMeta) =>
      meta.titles.map((title) => [title.level, title.minStanding, title.maxStanding]);
    const cetus = SYNDICATE_RANKS.find((meta) => meta.tag === "CetusSyndicate");
    if (!cetus) throw new Error("Cetus missing from the rank table");
    expect(ladder(fornax())).toEqual(ladder(cetus));
    expect(ladder(glaive())).toEqual(ladder(cetus));
  });

  it("labels the Fornax credit cost as Bits with the Bit coin", () => {
    expect(costCurrency(fornax())).toEqual({
      tileKey: "bits",
      labelKey: "syndicates.bits",
      iconItemType: FORNAX_BIT_ITEM,
    });
  });

  it("keeps plain credits for every generated syndicate", () => {
    for (const meta of generated.syndicates as SyndicateMeta[]) {
      expect(costCurrency(meta)).toEqual({
        tileKey: "credits",
        labelKey: "common.credits",
        iconItemType: null,
      });
    }
  });
});
