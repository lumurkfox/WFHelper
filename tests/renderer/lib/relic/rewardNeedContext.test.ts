import { describe, expect, it } from "vitest";

import { buildSafetyContext } from "../../../../src/lib/inventory/safetyRules.js";
import {
  buildRewardGameRefsBySlug,
  buildRewardNeedContext,
  rewardLookupNameKeys,
} from "../../../../src/lib/relic/rewardNeedContext.js";
import type { RelicReward } from "../../../../src/types/relics.js";

const chassis = "/Lotus/Types/Recipes/Warframes/SarynPrimeChassisComponent";
const reward: RelicReward = {
  name: "Saryn Prime Chassis Blueprint",
  uniqueName: null,
  rarity: "Common",
  chance: 25,
  urlName: " SARYN_PRIME_CHASSIS ",
  ducats: 45,
};

describe("rewardLookupNameKeys", () => {
  it("normalizes quantities, punctuation and blueprint names for icon lookup", () => {
    expect(rewardLookupNameKeys("2X Bo’s Prime—Handle Blueprint")).toEqual([
      "bos prime handle blueprint",
      "bos prime handle",
    ]);
    expect(rewardLookupNameKeys("  ")).toEqual([]);
  });

  it("recognizes the legacy Riven Silver spelling", () => {
    expect(rewardLookupNameKeys("3X Riven Silver")).toEqual(["riven sliver"]);
  });
});

describe("buildRewardNeedContext", () => {
  const gameRefBySlug = buildRewardGameRefsBySlug({
    missing: { url_name: "saryn_prime_chassis", gameRef: " " },
    chassis: { url_name: " SARYN_PRIME_CHASSIS ", gameRef: ` ${chassis} ` },
    duplicate: { url_name: "saryn_prime_chassis", gameRef: "/Lotus/Duplicate" },
    noSlug: { url_name: " ", gameRef: "/Lotus/WithoutSlug" },
  });
  const context = buildRewardNeedContext({
    safety: buildSafetyContext({ itemDb: {}, ownedCounts: new Map() }),
    foundry: { building: [], recipes: [] },
    masteryData: null,
    parsedItems: [
      { name: "Localized chassis", internalName: chassis },
      { name: "Riven Sliver", internalName: "/Lotus/RivenFragment", amount: 2 },
      { name: "Lex Prime Barrel", internalName: "/Lotus/Barrel", amount: 1 },
      { name: "Lex Prime Receiver", internalName: "/Lotus/Receiver", amount: 0 },
    ],
    gameRefBySlug,
  });

  it("falls back to the first usable market reference when the reward has no unique name", () => {
    expect(gameRefBySlug).toEqual({ saryn_prime_chassis: chassis });
    expect(context.uniqueNameOf(reward)).toBe(chassis);
    expect(context.uniqueNameOf({ ...reward, uniqueName: " /Lotus/Explicit " })).toBe(
      "/Lotus/Explicit",
    );
    expect(context.uniqueNameOf({ ...reward, urlName: null })).toBeNull();
  });

  it("checks positive inventory stacks by market reference or normalized name", () => {
    expect(context.ownedByName(reward)).toBe(true);
    expect(context.ownedByName({ ...reward, urlName: null })).toBe(false);

    const withoutSlug = { ...reward, urlName: null };
    expect(context.ownedByName({ ...withoutSlug, name: "2X Riven Silver" })).toBe(true);
    expect(context.ownedByName({ ...withoutSlug, name: "LEX PRIME BARREL Blueprint" })).toBe(true);
    expect(context.ownedByName({ ...withoutSlug, name: "Lex Prime Receiver" })).toBe(false);
  });
});
