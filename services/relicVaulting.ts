import type { WfcdItem } from "./bundledGameData";

type RelicVaultFields = Pick<WfcdItem, "vaulted" | "drops"> & { dropCount?: number };
type RelicEligibilityFields = RelicVaultFields & Pick<WfcdItem, "name">;

const QUALITIES = new Set(["Intact", "Exceptional", "Flawless", "Radiant"]);
export const TIERS = new Set(["Lith", "Meso", "Neo", "Axi", "Requiem", "Vanguard"]);

// A refinement row reads "<Tier> <code> <Quality>", e.g. "Lith A1 Intact". Rows such as
// "Requiem Eterna Relic" are relic-shaped but are not refinements of a droppable relic.
export function isRelicRefinementName(name: string | undefined): boolean {
  const parts = (name || "").split(" ");
  if (parts.length < 3) return false;
  return QUALITIES.has(parts[parts.length - 1]) && TIERS.has(parts[0]);
}

function dropCountOf(relic: RelicVaultFields): number {
  return relic.dropCount ?? relic.drops?.length ?? 0;
}

// True when the source lists drops for at least one relic refinement. A release that lost every
// drop list must not read as "every relic is vaulted", even if a non-refinement row keeps drops.
export function hasRelicDropData(relics: Iterable<RelicEligibilityFields>): boolean {
  for (const relic of relics) {
    if (isRelicRefinementName(relic.name) && dropCountOf(relic) > 0) return true;
  }
  return false;
}

// With drop data, a relic is vaulted when it drops nowhere: against the live table, @wfcd/items
// 1.1276.58 lists drops correctly for all 840 relics, but its vaulted flag is wrong for 56 of
// them, in both directions (Lith C15 flagged unvaulted with no drops, Lith A14 flagged vaulted
// while it drops). WFCD omits `drops` when a relic has none. Without refinement drop data, the
// flag decides, except that a row listing its own drops is never vaulted.
export function isRelicVaulted(relic: RelicVaultFields, sourceHasDrops: boolean): boolean {
  const drops = dropCountOf(relic);
  if (!sourceHasDrops) return Boolean(relic.vaulted) && drops === 0;
  return drops === 0;
}
