import { describe, expect, it } from "vitest";

import { buildSafetyContext } from "../../../../src/lib/inventory/safetyRules.js";
import { REWARD_LEGEND } from "../../../../src/lib/relic/rewardLegend.js";
import {
  rewardMark,
  type RewardMark,
  type RewardNeedContext,
} from "../../../../src/lib/relic/rewardNeed.js";
import de from "../../../../src/i18n/de.json";
import en from "../../../../src/i18n/en.json";
import ko from "../../../../src/i18n/ko.json";
import zh from "../../../../src/i18n/zh.json";
import type { ItemDbEntry } from "../../../../src/types/inventory.js";
import type { RelicReward } from "../../../../src/types/relics.js";

const FRAME = "/Lotus/Powersuits/Mag/MagPrime";
const PART = "/Lotus/Types/Recipes/WarframeRecipes/MagPrimeChassisComponent";
const FORMA_BP = "/Lotus/Types/Recipes/Components/FormaBlueprint";

const ITEM_DB: Record<string, ItemDbEntry> = {
  [FRAME]: {
    name: "Mag Prime",
    masterable: true,
    components: [{ name: "Chassis", uniqueName: PART, itemCount: 1 }],
  },
  [PART]: { name: "Mag Prime Chassis", isBuildComponent: true, componentOf: FRAME },
};

function reward(name: string, uniqueName: string): RelicReward {
  return { name, uniqueName, rarity: "Common", chance: 25, urlName: null, ducats: 15 };
}

function context(options: { held?: boolean; mastered?: boolean }): RewardNeedContext {
  const mastery = new Map(options.mastered ? [[FRAME, "mastered" as const]] : []);
  return {
    safety: buildSafetyContext({
      itemDb: ITEM_DB,
      masteredUniqueNames: new Set(mastery.keys()),
      ownedCounts: new Map(),
      buildingUniqueNames: new Set(),
    }),
    building: new Set(),
    mastery,
    uniqueNameOf: (r) => r.uniqueName || null,
    ownedByName: () => options.held === true,
  };
}

describe("the reward icon key", () => {
  it("has one entry for every mark a reward icon can carry", () => {
    const part = reward("Mag Prime Chassis", PART);
    const seen = new Set<RewardMark>([
      rewardMark(part, context({ held: true })),
      rewardMark(part, context({ mastered: true })),
      rewardMark(part, context({})),
      rewardMark(reward("Forma Blueprint", FORMA_BP), context({})),
    ]);
    expect(seen).toEqual(new Set<RewardMark>(["held", "notNeeded", null]));
    expect(new Set(REWARD_LEGEND.map((entry) => entry.mark))).toEqual(seen);
    expect(new Set(REWARD_LEGEND.map((entry) => entry.mark)).size).toBe(REWARD_LEGEND.length);
  });

  it("reads solid, dashed, then plain", () => {
    expect(REWARD_LEGEND.map((entry) => entry.mark)).toEqual(["held", "notNeeded", null]);
  });

  it("has a label and an explanation in every language", () => {
    for (const [code, catalogue] of Object.entries({ en, de, ko, zh })) {
      const strings = catalogue as Record<string, string>;
      for (const entry of REWARD_LEGEND) {
        for (const key of [entry.labelKey, entry.titleKey]) {
          expect(strings[key], `${code} ${key}`).toBeTruthy();
        }
      }
      expect(strings["relics.rewardLegend.label"], `${code} label`).toBeTruthy();
    }
  });

  // A held Forma Blueprint is an item, not a filtered-out resource, so it draws solid:
  // the plain entry must not name Forma, and the Owned entry must not say "part".
  it("describes held resources the way rewardMark draws them", () => {
    expect(rewardMark(reward("Forma Blueprint", FORMA_BP), context({ held: true }))).toBe("held");
    const strings = en as Record<string, string>;
    expect(strings["relics.rewardLegend.neededTitle"]).not.toMatch(/forma/i);
    expect(strings["relics.rewardLegend.heldTitle"]).not.toMatch(/\bpart\b/i);
  });

  it("gives the card tooltip and the key the same reason for a dashed icon", () => {
    for (const [code, catalogue] of Object.entries({ en, de, ko, zh })) {
      const strings = catalogue as Record<string, string>;
      expect(strings["relics.rewardNotNeeded"].toLowerCase(), code).toContain(
        strings["relics.rewardLegend.notNeededTitle"].toLowerCase(),
      );
    }
  });
});
