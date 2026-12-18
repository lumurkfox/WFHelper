import { describe, expect, it } from "vitest";

import type { SyndicateWikiEntry } from "../../../../config/shared/syndicateWikiTypes.js";
import { standingToday } from "../../../../src/lib/syndicates/standingToday.js";

const midnight = Date.UTC(2026, 11, 12);
const now = midnight + 3_600_000;
const tomorrow = midnight + 86_400_000 + 3_600_000;

function entry(
  tag: string,
  kind: SyndicateWikiEntry["kind"],
  dailyField: string | null,
): SyndicateWikiEntry {
  return {
    tag,
    name: tag.replace("Syndicate", ""),
    kind,
    description: null,
    wikiPage: tag,
    community: false,
    colour: null,
    backgroundColour: null,
    iconPath: null,
    dailyBin: null,
    dailyField,
    tradeIns: [],
    tradeInsCappedByDailyLimit: false,
    offerings: [],
    ranks: [],
  };
}

const ENTRIES = [
  entry("SteelMeridianSyndicate", "aligned", "DailyAffiliation"),
  entry("RedVeilSyndicate", "aligned", "DailyAffiliation"),
  entry("NewLokaSyndicate", "aligned", "DailyAffiliation"),
  entry("CetusSyndicate", "openWorld", "DailyAffiliationCetus"),
  entry("SolarisSyndicate", "openWorld", "DailyAffiliationSolaris"),
  entry("KahlSyndicate", "milestone", null),
];

// MR 15: a 23,500 cap in every pool.
const INV = {
  PlayerLevel: 15,
  DailyAffiliation: 20_000,
  DailyAffiliationCetus: 500,
  DailyAffiliationSolaris: 23_500,
  Affiliations: [
    { Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 },
    { Tag: "RedVeilSyndicate", Standing: 1000, Title: 1 },
    { Tag: "CetusSyndicate", Standing: 1000, Title: 1 },
    { Tag: "KahlSyndicate", Standing: 0 },
  ],
};

describe("standingToday", () => {
  it("lists joined syndicates with today's standing against the cap, aligned ones as one pool", () => {
    expect(standingToday(ENTRIES, INV, now, now, {})).toEqual([
      {
        key: "aligned",
        names: ["SteelMeridian", "RedVeil"],
        shared: true,
        used: 3_500,
        cap: 23_500,
      },
      { key: "CetusSyndicate", names: ["Cetus"], shared: false, used: 23_000, cap: 23_500 },
    ]);
  });

  it("adds a syndicate the player set a rank goal for without having joined it", () => {
    const rows = standingToday(ENTRIES, INV, now, now, { SolarisSyndicate: 2 });
    expect(rows.map((row) => row.key)).toEqual(["aligned", "CetusSyndicate", "SolarisSyndicate"]);
    expect(rows[2]).toMatchObject({ used: 0, cap: 23_500 });
  });

  it("starts over at the daily reset when the inventory predates it", () => {
    const rows = standingToday(ENTRIES, INV, tomorrow, now, {});
    expect(rows.map((row) => row.used)).toEqual([0, 0]);
  });

  it("returns nothing without an inventory", () => {
    expect(standingToday(ENTRIES, null, now, now, { CetusSyndicate: 3 })).toEqual([]);
  });
});
