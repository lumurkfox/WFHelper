import { normalizeForSearch, normalizeForSlug } from "../../config/shared/textNormalize.js";
import type { WfmItemsLookup } from "../types/ipc.js";

export { normalizeForSearch as normalizeMarketName } from "../../config/shared/textNormalize.js";

export function normalizeLooseMarketName(value: string): string {
  return normalizeForSearch(value).replace(/[^a-z0-9]+/g, "");
}

export function toMarketSlug(name: string): string {
  return normalizeForSlug(name) ?? "";
}

// warframe.market's gameRef points at DE's internalName but does not promise its
// casing, so every join on it folds through this one rule. It is a lookup key
// only: itemDb stays keyed by the exact internalName.
export function gameRefKey(value: unknown): string {
  return normalizeForSearch(value);
}

/** Every game reference warframe.market lists, folded through gameRefKey. */
export function marketGameRefSet(lookup: WfmItemsLookup): Set<string> {
  const refs = new Set<string>();
  for (const item of Object.values(lookup)) {
    const key = gameRefKey(item.gameRef);
    if (key) refs.add(key);
  }
  return refs;
}
