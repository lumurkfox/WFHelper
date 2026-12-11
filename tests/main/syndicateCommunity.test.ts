import { describe, expect, it } from "vitest";

import { withCommunitySyndicates } from "../../src/data/syndicateCommunity.js";
import { SYNDICATE_RANKS } from "../../src/data/syndicateRanks.js";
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

  it("reads a Fornax standing and plans its next rank-up", () => {
    const inventory = {
      Affiliations: [{ Tag: FORNAX_TAG, Title: 2, Standing: 30000 }],
    } as unknown as RawInventoryData;

    const status = syndicateStatus(inventory, fornax());
    expect(status).toMatchObject({
      level: 2,
      title: "Feature",
      nextLevel: 3,
      standingToNext: 14000,
      dailyRemaining: null,
    });
    const [step] = planSteps(inventory, fornax(), 3);
    expect(step).toMatchObject({ level: 3, title: "Headliner", standingNeeded: 14000 });
    expect(step?.credits).toBe(50000);
    expect(step?.items.map((entry) => entry.name)).toContain("Fornax Alliance Queen Card");
  });

  it("flags the placeholder Blockbuster rank", () => {
    const blockbuster = fornax().titles.find((title) => title.level === 5);
    expect(blockbuster).toMatchObject({ name: "Blockbuster", minStanding: 99000 });
    expect(blockbuster?.sacrifice).toBeUndefined();
    expect(blockbuster?.costUnknown).toBe(true);

    const inventory = {
      Affiliations: [{ Tag: FORNAX_TAG, Title: 4, Standing: 80000 }],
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
});
