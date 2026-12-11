import { describe, expect, it } from "vitest";

import { relicGroupHasMatchingReward } from "../../../../config/shared/relicSearch.js";
import { buildSafetyContext } from "../../../../src/lib/inventory/safetyRules.js";
import {
  isRewardNeeded,
  rewardMark,
  type RewardNeedContext,
} from "../../../../src/lib/relic/rewardNeed.js";
import type { ItemDbEntry, MasteryStatus } from "../../../../src/types/inventory.js";
import type { RelicGroup, RelicReward } from "../../../../src/types/relics.js";

const CHASSIS_COMPONENT = "/Lotus/Types/Recipes/WarframeRecipes/SarynPrimeChassisComponent";
const CHASSIS_BLUEPRINT = "/Lotus/Types/Recipes/WarframeRecipes/SarynPrimeChassisBlueprint";
const SARYN_PRIME = "/Lotus/Powersuits/Mag/SarynPrime";
const LEX_BARREL = "/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeLexBarrel";
const LEX_PRIME = "/Lotus/Weapons/Tenno/Pistol/PrimeLex";
const AKLEX_PRIME = "/Lotus/Weapons/Tenno/Pistol/PrimeAkLex";
const FORMA = "/Lotus/Types/Items/MiscItems/Forma";
const FORMA_BP = "/Lotus/Types/Recipes/Components/FormaBlueprint";

const ITEM_DB: Record<string, ItemDbEntry> = {
  [SARYN_PRIME]: {
    name: "Saryn Prime",
    masterable: true,
    components: [{ name: "Chassis", uniqueName: CHASSIS_COMPONENT, itemCount: 1 }],
  },
  [CHASSIS_COMPONENT]: {
    name: "Saryn Prime Chassis",
    isBuildComponent: true,
    componentOf: SARYN_PRIME,
  },
  [LEX_PRIME]: {
    name: "Lex Prime",
    masterable: true,
    components: [{ name: "Barrel", uniqueName: LEX_BARREL, itemCount: 1 }],
  },
  [LEX_BARREL]: { name: "Lex Prime Barrel", isBuildComponent: true, componentOf: LEX_PRIME },
  [AKLEX_PRIME]: {
    name: "Aklex Prime",
    masterable: true,
    components: [{ name: "Lex Prime", uniqueName: LEX_PRIME, itemCount: 2 }],
  },
  [FORMA]: { name: "Forma" },
  [FORMA_BP]: { name: "Forma Blueprint", componentOf: FORMA },
};

function makeReward(overrides: Partial<RelicReward> = {}): RelicReward {
  return {
    name: "Saryn Prime Chassis",
    uniqueName: CHASSIS_COMPONENT,
    rarity: "Common",
    chance: 25,
    urlName: "saryn_prime_chassis",
    ducats: 45,
    ...overrides,
  };
}

interface ContextOverrides {
  itemDb?: Record<string, ItemDbEntry>;
  owned?: Record<string, number>;
  building?: string[];
  mastery?: Record<string, MasteryStatus>;
  /** Absent means no mastery data at all, which degrades the recipe walk. */
  masteryKnown?: boolean;
  ownedByName?: boolean;
}

function makeContext(overrides: ContextOverrides = {}): RewardNeedContext {
  const mastery = overrides.mastery ?? {};
  const mastered = new Set(
    Object.entries(mastery)
      .filter(([, status]) => status === "mastered")
      .map(([uniqueName]) => uniqueName),
  );
  const building = new Set(overrides.building ?? []);
  return {
    safety: buildSafetyContext({
      itemDb: overrides.itemDb ?? ITEM_DB,
      ...(overrides.masteryKnown === false ? {} : { masteredUniqueNames: mastered }),
      ownedCounts: new Map(Object.entries(overrides.owned ?? {})),
      buildingUniqueNames: building,
    }),
    building,
    mastery: new Map(Object.entries(mastery)),
    uniqueNameOf: (reward) => reward.uniqueName || null,
    ownedByName: () => overrides.ownedByName ?? false,
  };
}

describe("isRewardNeeded", () => {
  it("needs a reward nothing in the account accounts for", () => {
    expect(isRewardNeeded(makeReward(), makeContext())).toBe(true);
  });

  it("does not need a part held under the other spelling", () => {
    const ctx = makeContext({ owned: { [CHASSIS_BLUEPRINT]: 1 } });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(false);
  });

  it("does not need a part whose parent is in the foundry", () => {
    const ctx = makeContext({ building: [SARYN_PRIME] });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(false);
  });

  it("does not need a part whose parent is built", () => {
    const ctx = makeContext({ owned: { [SARYN_PRIME]: 1 } });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(false);
  });

  it("does not need a part whose parent is mastered but no longer owned", () => {
    const ctx = makeContext({ mastery: { [SARYN_PRIME]: "mastered" } });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(false);
  });

  it("does not need a whole item that is mastered", () => {
    const ctx = makeContext({
      itemDb: { [CHASSIS_COMPONENT]: { name: "Saryn Prime Chassis" } },
      mastery: { [CHASSIS_COMPONENT]: "mastered" },
    });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(false);
  });

  it("still needs a part whose parent is only in progress", () => {
    const ctx = makeContext({ mastery: { [SARYN_PRIME]: "progress" } });
    expect(isRewardNeeded(makeReward(), ctx)).toBe(true);
  });

  it("still needs a part of a mastered weapon that an unmastered akimbo pair consumes", () => {
    const barrel = makeReward({ name: "Lex Prime Barrel", uniqueName: LEX_BARREL });
    const ctx = makeContext({ owned: { [LEX_PRIME]: 1 }, mastery: { [LEX_PRIME]: "mastered" } });
    expect(isRewardNeeded(barrel, ctx)).toBe(true);
    const settled = makeContext({
      owned: { [LEX_PRIME]: 1 },
      mastery: { [LEX_PRIME]: "mastered", [AKLEX_PRIME]: "mastered" },
    });
    expect(isRewardNeeded(barrel, settled)).toBe(false);
  });

  it("stops needing a part once the account holds every claimed copy", () => {
    const barrel = makeReward({ name: "Lex Prime Barrel", uniqueName: LEX_BARREL });
    expect(isRewardNeeded(barrel, makeContext({ owned: { [LEX_BARREL]: 1 } }))).toBe(true);
    expect(isRewardNeeded(barrel, makeContext({ owned: { [LEX_BARREL]: 3 } }))).toBe(false);
  });

  it("falls back to the reward's own copies without mastery data", () => {
    expect(isRewardNeeded(makeReward(), makeContext({ masteryKnown: false }))).toBe(true);
    const held = makeContext({ masteryKnown: false, owned: { [CHASSIS_COMPONENT]: 1 } });
    expect(isRewardNeeded(makeReward(), held)).toBe(false);
  });

  it("falls back to the name check when the reward has no uniqueName", () => {
    const reward = makeReward({ uniqueName: null });
    expect(isRewardNeeded(reward, makeContext({ owned: { [SARYN_PRIME]: 1 } }))).toBe(true);
    expect(isRewardNeeded(reward, makeContext({ ownedByName: true }))).toBe(false);
  });
});

// The Relics filter "Rewards: Needed" asks RelicsView's groupHasNeededReward, which is
// relicGroupHasMatchingReward(group, isRewardNeeded); the overlay push
// (neededRewardKeysForOverlay) calls the same function.
describe("a relic whose only unsettled reward is Forma Blueprint", () => {
  const FORMA_REWARD = makeReward({
    name: "Forma Blueprint",
    uniqueName: FORMA_BP,
    rarity: "Common",
    urlName: "forma_blueprint",
    ducats: null,
  });
  const BARREL_REWARD = makeReward({
    name: "Lex Prime Barrel",
    uniqueName: LEX_BARREL,
    urlName: "lex_prime_barrel",
  });
  // Saryn Prime is mastered, Lex Prime and Aklex Prime are mastered, Forma is consumed on use.
  const settledAccount = {
    owned: { [LEX_PRIME]: 1 },
    mastery: {
      [SARYN_PRIME]: "mastered",
      [LEX_PRIME]: "mastered",
      [AKLEX_PRIME]: "mastered",
    } as Record<string, MasteryStatus>,
  };

  function groupOf(rewards: RelicReward[]): RelicGroup {
    return {
      key: "Neo T5",
      name: "Neo T5",
      tier: "Neo",
      code: "T5",
      imageUrl: null,
      qualities: { intact: { uniqueName: null, rewards } },
    };
  }

  function groupHasNeededReward(group: RelicGroup, ctx: RewardNeedContext): boolean {
    return relicGroupHasMatchingReward(group, (reward) => isRewardNeeded(reward, ctx));
  }

  it("does not need Forma Blueprint when the account holds none", () => {
    expect(isRewardNeeded(FORMA_REWARD, makeContext(settledAccount))).toBe(false);
  });

  it("does not count the relic as having a needed reward", () => {
    const group = groupOf([makeReward(), BARREL_REWARD, FORMA_REWARD]);
    expect(groupHasNeededReward(group, makeContext(settledAccount))).toBe(false);
  });

  it("is settled without the Forma reward too", () => {
    const group = groupOf([makeReward(), BARREL_REWARD]);
    expect(groupHasNeededReward(group, makeContext(settledAccount))).toBe(false);
  });

  it("does not need Forma Blueprint with no uniqueName, by name, quantity-prefixed name or slug", () => {
    const ctx = makeContext(settledAccount);
    const bare = { uniqueName: null, ducats: null };
    expect(isRewardNeeded(makeReward({ ...bare, name: "Forma Blueprint" }), ctx)).toBe(false);
    expect(isRewardNeeded(makeReward({ ...bare, name: "2X Forma Blueprint" }), ctx)).toBe(false);
    expect(
      isRewardNeeded(
        makeReward({ ...bare, name: "Forma", urlName: "forma_blueprint" }),
        makeContext(),
      ),
    ).toBe(false);
  });

  it("does not exempt other Forma items", () => {
    const umbra = makeReward({ name: "Umbra Forma Blueprint", uniqueName: null, urlName: null });
    expect(isRewardNeeded(umbra, makeContext())).toBe(true);
  });

  it("still counts the relic when a non-Forma reward is unowned and unmastered", () => {
    const ctx = makeContext({ owned: {}, mastery: {} });
    const group = groupOf([makeReward(), FORMA_REWARD]);
    expect(isRewardNeeded(makeReward(), ctx)).toBe(true);
    expect(groupHasNeededReward(group, ctx)).toBe(true);
  });
});

// #63 follow-up: Forma is not the only reward no build ever claims. Consumables and
// resources are never collection targets, so a relic offering one is not "needed" for it.
describe("a relic whose only unheld reward is a consumable", () => {
  const CONSUMABLES: Array<[string, Partial<RelicReward>]> = [
    [
      "Kuva",
      { name: "1200X Kuva", uniqueName: "/Lotus/Types/Items/MiscItems/Kuva", urlName: null },
    ],
    [
      "Riven Sliver",
      {
        name: "Riven Sliver",
        uniqueName: "/Lotus/Types/Items/MiscItems/RivenFragment",
        urlName: null,
      },
    ],
    [
      "Exilus Weapon Adapter Blueprint",
      {
        name: "Exilus Weapon Adapter Blueprint",
        uniqueName: "/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint",
        urlName: null,
      },
    ],
    [
      "Ayatan Amber Star",
      {
        name: "Ayatan Amber Star",
        uniqueName: "/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB",
        urlName: "ayatan_amber_star",
      },
    ],
  ];
  const settled = {
    owned: { [LEX_PRIME]: 1 },
    mastery: {
      [SARYN_PRIME]: "mastered",
      [LEX_PRIME]: "mastered",
      [AKLEX_PRIME]: "mastered",
    } as Record<string, MasteryStatus>,
  };

  it.each(CONSUMABLES)("does not need %s by uniqueName", (_label, fields) => {
    expect(isRewardNeeded(makeReward({ ...fields, ducats: null }), makeContext(settled))).toBe(
      false,
    );
  });

  it.each(CONSUMABLES)("does not need %s by name alone", (_label, fields) => {
    const bare = makeReward({ ...fields, uniqueName: null, urlName: null, ducats: null });
    expect(isRewardNeeded(bare, makeContext(settled))).toBe(false);
  });

  it("does not count a relic offering only settled gear and consumables", () => {
    const group: RelicGroup = {
      key: "Neo T5",
      name: "Neo T5",
      tier: "Neo",
      code: "T5",
      imageUrl: null,
      qualities: {
        intact: {
          uniqueName: null,
          rewards: [
            makeReward({ name: "Lex Prime Barrel", uniqueName: LEX_BARREL }),
            ...CONSUMABLES.map(([, fields]) => makeReward({ ...fields, ducats: null })),
          ],
        },
      },
    };
    const ctx = makeContext(settled);
    expect(relicGroupHasMatchingReward(group, (reward) => isRewardNeeded(reward, ctx))).toBe(false);
  });
});

// The planner's reward icons: the report was a Citrine part left grey while
// Citrine Prime itself was built and mastered.
describe("rewardMark", () => {
  it("marks a part held when the inventory has a copy", () => {
    expect(rewardMark(makeReward(), makeContext({ ownedByName: true }))).toBe("held");
  });

  it("marks a part not needed once the item it builds is owned or mastered", () => {
    expect(rewardMark(makeReward(), makeContext({ owned: { [SARYN_PRIME]: 1 } }))).toBe(
      "notNeeded",
    );
    expect(rewardMark(makeReward(), makeContext({ mastery: { [SARYN_PRIME]: "mastered" } }))).toBe(
      "notNeeded",
    );
  });

  it("leaves a still-wanted part and a consumable unmarked", () => {
    expect(rewardMark(makeReward(), makeContext())).toBeNull();
    const forma = makeReward({
      name: "Forma Blueprint",
      uniqueName: FORMA_BP,
      urlName: "forma_blueprint",
      ducats: null,
    });
    expect(rewardMark(forma, makeContext())).toBeNull();
  });
});
