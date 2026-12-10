import {
  componentUniqueNameAliases,
  ownedComponentCount,
} from "../../../config/shared/componentNames.js";
import { stripQuantityPrefix } from "../../../config/shared/quantityPrefix.js";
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

const FORMA_BLUEPRINT_UNIQUE_NAME = "/Lotus/Types/Recipes/Components/FormaBlueprint";

/** Forma Blueprint is consumed on use, so the account never holds one and it would
 *  read as needed forever. It is identified by uniqueName or, for rewards that
 *  carry none, by name or slug ("2X Forma Blueprint" folds to the plain name). */
function isFormaBlueprint(reward: RelicReward): boolean {
  if (reward.uniqueName === FORMA_BLUEPRINT_UNIQUE_NAME) return true;
  const name = stripQuantityPrefix(reward.name).trim().toLowerCase();
  return name === "forma blueprint" || reward.urlName === "forma_blueprint";
}

/** A part is needed while the builds above it, at any depth, claim more copies
 *  than the account holds; anything else is needed until held or mastered.
 *  Mastered gear the player sold stays unneeded. Forma Blueprint is never needed. */
export function isRewardNeeded(reward: RelicReward, ctx: RewardNeedContext): boolean {
  if (isFormaBlueprint(reward)) return false;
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
