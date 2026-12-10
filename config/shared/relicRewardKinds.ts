import { stripQuantityPrefix } from "./quantityPrefix";

/** What a relic reward says about itself. Relic rewards carry a uniqueName and a
 *  WFM slug when the data has them; overlay cards may carry neither. */
export interface RelicRewardIdentity {
  name?: unknown;
  uniqueName?: unknown;
  urlName?: unknown;
}

interface RewardKind {
  uniqueName: string;
  /** Lowercase display name, quantity prefix stripped ("1200X Kuva" is "kuva"). */
  name: string;
  /** WFM slug, only for entries the market lists. */
  urlName?: string;
}

const FORMA_BLUEPRINT: RewardKind = {
  uniqueName: "/Lotus/Types/Recipes/Components/FormaBlueprint",
  name: "forma blueprint",
  urlName: "forma_blueprint",
};

/** Relic rewards that are consumables, not collection targets: gear the player has
 *  not built or mastered, or a part a build still claims, is "needed"; none of these
 *  is gear and none is ever claimed by a build. Listed from every distinct non-prime
 *  reward in the bundled relic data (@wfcd/items Relics.json). Not listed on purpose:
 *  the Requiem mods (Lohk, Xata, ...) are mods, not consumables, and the Kavasa and
 *  Odonata Prime parts feed real builds. */
const CONSUMABLE_REWARDS: readonly RewardKind[] = [
  // Applied to a frame or weapon and used up.
  FORMA_BLUEPRINT,
  // Built into an Exilus Weapon Adapter, which is consumed when slotted into a weapon.
  {
    uniqueName: "/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint",
    name: "exilus weapon adapter blueprint",
  },
  // A currency spent on cycling riven mods; stacks of it are not a goal.
  { uniqueName: "/Lotus/Types/Items/MiscItems/Kuva", name: "kuva" },
  // A currency traded in at Palladino for riven mods and Kuva; stacks of it are not a goal.
  { uniqueName: "/Lotus/Types/Items/MiscItems/RivenFragment", name: "riven sliver" },
  // Sold for Endo or socketed into an Ayatan Sculpture, which consumes it.
  {
    uniqueName: "/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB",
    name: "ayatan amber star",
    urlName: "ayatan_amber_star",
  },
];

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function matchesKind(reward: RelicRewardIdentity, kind: RewardKind): boolean {
  if (text(reward.uniqueName) === kind.uniqueName) return true;
  if (kind.urlName && text(reward.urlName).trim().toLowerCase() === kind.urlName) return true;
  return stripQuantityPrefix(text(reward.name)).trim().toLowerCase() === kind.name;
}

/** Forma Blueprint, by uniqueName, slug or name ("2X Forma Blueprint" folds to the
 *  plain name, any casing). Umbra Forma Blueprint is a different reward. */
export function isFormaBlueprintReward(reward: RelicRewardIdentity): boolean {
  return matchesKind(reward, FORMA_BLUEPRINT);
}

/** Forma Blueprint and the other consumable or resource rewards a relic can drop. */
export function isConsumableRelicReward(reward: RelicRewardIdentity): boolean {
  return CONSUMABLE_REWARDS.some((kind) => matchesKind(reward, kind));
}
