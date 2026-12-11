import {
  componentUniqueNameAliases,
  ownedComponentCount,
} from "../../../config/shared/componentNames.js";
import { isConsumableRelicReward } from "../../../config/shared/relicRewardKinds.js";
import { consumersOf, partConsumerIndex } from "../inventory/partConsumers.js";
import { recipeCopiesFor, type SafetyContext } from "../inventory/safetyRules.js";
import type { MasteryStatus } from "../../types/inventory.js";
import type { RelicReward } from "../../types/relics.js";

export interface RewardNeedContext {
  /** The safe-to-sell engine's context; its demand walk says what a part still owes. */
  safety: SafetyContext;
  /** Product uniqueNames sitting in the foundry, building or claimable. */
  building: ReadonlySet<string>;
  mastery: ReadonlyMap<string, MasteryStatus>;
  /** reward.uniqueName, else the WFM gameRef behind reward.urlName. */
  uniqueNameOf: (reward: RelicReward) => string | null;
  /** The parsed-inventory name/gameRef ownership check. */
  ownedByName: (reward: RelicReward) => boolean;
}

function heldOrMastered(uniqueName: string, ctx: RewardNeedContext): boolean {
  if (ownedComponentCount(uniqueName, ctx.safety.ownedCounts) > 0) return true;
  return componentUniqueNameAliases(uniqueName).some(
    (alias) => ctx.building.has(alias) || ctx.mastery.get(alias) === "mastered",
  );
}

/** A part is needed while the builds above it, at any depth, claim more copies
 *  than the account holds; anything else is needed until held or mastered.
 *  Mastered gear the player sold stays unneeded. "Needed" means gear not yet built or
 *  mastered, or a part a build still claims; consumables and resources (Forma
 *  Blueprint, Kuva, Riven Sliver, ...) are never collection targets, so they are never
 *  needed even when none is held and no tracked build claims them. */
export function isRewardNeeded(reward: RelicReward, ctx: RewardNeedContext): boolean {
  if (isConsumableRelicReward(reward)) return false;
  if (ctx.ownedByName(reward)) return false;

  const uniqueName = ctx.uniqueNameOf(reward);
  if (!uniqueName) return true;

  // Without mastery data the walk cannot run and the reward's own copies decide.
  if (!ctx.safety.degradedRules.includes("unmasteredRecipe")) {
    const claimed = recipeCopiesFor(ctx.safety, uniqueName);
    if (claimed > 0) return claimed > ownedComponentCount(uniqueName, ctx.safety.ownedCounts);
    if (consumersOf(partConsumerIndex(ctx.safety.itemDb), uniqueName).length > 0) return false;
  }

  return !heldOrMastered(uniqueName, ctx);
}

/** What the planner's reward icon shows: "held" for a copy in the inventory,
 *  "notNeeded" when the Needed filter would skip it (the item it builds is owned,
 *  building or mastered), and nothing for consumables or parts still wanted. */
export type RewardMark = "held" | "notNeeded" | null;

export function rewardMark(reward: RelicReward, ctx: RewardNeedContext): RewardMark {
  if (ctx.ownedByName(reward)) return "held";
  if (isConsumableRelicReward(reward)) return null;
  return isRewardNeeded(reward, ctx) ? null : "notNeeded";
}
