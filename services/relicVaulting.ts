import type { WfcdItem } from "./bundledGameData";

type RelicVaultFields = Pick<WfcdItem, "vaulted" | "drops"> & { dropCount?: number };

// @wfcd/items 1.1276.6 flags the 15 Citrine Prime relics vaulted while listing their
// mission drops. A relic that still drops somewhere is not vaulted, whatever the flag says.
export function isRelicVaulted(relic: RelicVaultFields): boolean {
  const drops = relic.dropCount ?? relic.drops?.length ?? 0;
  return Boolean(relic.vaulted) && drops === 0;
}
