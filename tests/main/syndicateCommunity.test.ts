import { describe, expect, it } from "vitest";

import { withCommunitySyndicates } from "../../src/data/syndicateCommunity.js";
import { SYNDICATE_RANKS } from "../../src/data/syndicateRanks.js";
import { costCurrency, FORNAX_BIT_ITEM } from "../../src/lib/syndicates/currency.js";
import { planSteps, syndicateStatus } from "../../src/lib/syndicates/rankup.js";
import type { SyndicateMeta } from "../../config/shared/syndicateTypes.js";
import type { RawInventoryData } from "../../src/types/inventory.js";

const FORNAX_TAG = "TauFornaxSyndicate";

function fornax(): SyndicateMeta {
  const meta = SYNDICATE_RANKS.find((entry) => entry.tag === FORNAX_TAG);
  if (!meta) throw new Error("Fornax Alliance missing from the rank table");
  return meta;
}

describe("community syndicates", () => {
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
  });

  it("labels the Fornax credit cost as Bits with the Bit coin", () => {
    expect(costCurrency(fornax())).toEqual({
      tileKey: "bits",
      labelKey: "syndicates.bits",
      iconItemType: FORNAX_BIT_ITEM,
    });
  });

  it("keeps plain credits for every generated syndicate", () => {
    for (const meta of SYNDICATE_RANKS.filter((entry) => entry.tag !== FORNAX_TAG)) {
      expect(costCurrency(meta)).toEqual({
        tileKey: "credits",
        labelKey: "common.credits",
        iconItemType: null,
      });
    }
  });
});
