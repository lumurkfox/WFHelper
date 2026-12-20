import { describe, expect, it } from "vitest";

import {
  matchesRivenFinderType,
  matchesRivenPolarity,
  rivenFinderSlotCounts,
  rivenListingWhisper,
} from "../../../src/lib/rivenFinder.js";
import type { WfmRivenListing } from "../../../src/types/ipc.js";

const stats = (pos: number, neg: number) => [
  ...Array.from({ length: pos }, () => ({ positive: true })),
  ...Array.from({ length: neg }, () => ({ positive: false })),
];

describe("matchesRivenFinderType", () => {
  it("matches each supported riven layout strictly", () => {
    expect(matchesRivenFinderType(stats(3, 1), "")).toBe(true);
    expect(matchesRivenFinderType(stats(2, 0), "")).toBe(true);

    expect(matchesRivenFinderType(stats(3, 1), "3p1n")).toBe(true);
    expect(matchesRivenFinderType(stats(2, 1), "3p1n")).toBe(false);
    expect(matchesRivenFinderType(stats(3, 0), "3p1n")).toBe(false);

    expect(matchesRivenFinderType(stats(2, 1), "2p1n")).toBe(true);
    expect(matchesRivenFinderType(stats(3, 1), "2p1n")).toBe(false);

    expect(matchesRivenFinderType(stats(2, 0), "2p")).toBe(true);
    expect(matchesRivenFinderType(stats(2, 1), "2p")).toBe(false);

    expect(matchesRivenFinderType(stats(3, 0), "3p")).toBe(true);
    expect(matchesRivenFinderType(stats(3, 1), "3p")).toBe(false);
  });
});

describe("rivenFinderSlotCounts", () => {
  it("returns the matching positive and negative attribute slot counts", () => {
    expect(rivenFinderSlotCounts("")).toEqual({ positives: 3, negatives: 1 });
    expect(rivenFinderSlotCounts("3p1n")).toEqual({ positives: 3, negatives: 1 });
    expect(rivenFinderSlotCounts("2p1n")).toEqual({ positives: 2, negatives: 1 });
    expect(rivenFinderSlotCounts("2p")).toEqual({ positives: 2, negatives: 0 });
    expect(rivenFinderSlotCounts("3p")).toEqual({ positives: 3, negatives: 0 });
  });
});

describe("matchesRivenPolarity", () => {
  it("treats empty selection as any and compares normalized polarities", () => {
    expect(matchesRivenPolarity(undefined, "")).toBe(true);
    expect(matchesRivenPolarity("madurai", "")).toBe(true);
    expect(matchesRivenPolarity("Madurai", "madurai")).toBe(true);
    expect(matchesRivenPolarity("AP_ATTACK", "madurai")).toBe(true);
    expect(matchesRivenPolarity("naramon", "vazarin")).toBe(false);
    expect(matchesRivenPolarity(undefined, "madurai")).toBe(false);
  });
});

describe("rivenListingWhisper", () => {
  const baseListing: WfmRivenListing = {
    id: "abc",
    seller: "Nx.Sky",
    sellerStatus: "ingame",
    platinum: 35,
    buyoutPrice: 35,
    startingPrice: null,
    isDirectSell: true,
    rerolls: 0,
    stats: [],
  };

  it("prefers the prebuilt whisper from main", () => {
    expect(rivenListingWhisper({ ...baseListing, whisper: "/w Nx.Sky custom" }, "Zenith")).toBe(
      "/w Nx.Sky custom",
    );
  });

  it("falls back to the alert whisper formatter for buyout listings only", () => {
    expect(
      rivenListingWhisper(
        { ...baseListing, weaponUrlName: "zenith", rivenName: "[visi-croni]" },
        "Zenith",
      ),
    ).toBe(
      '/w Nx.Sky Hi! I want to buy: "Zenith Visi-croni" for 35 platinum. (warframe.market via WFHelper)',
    );
    expect(
      rivenListingWhisper(
        { ...baseListing, buyoutPrice: null, startingPrice: 35, isDirectSell: false },
        "Zenith",
      ),
    ).toBeUndefined();
  });
});
