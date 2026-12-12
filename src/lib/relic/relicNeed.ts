import {
  availableRewardKeys,
  needChance,
  relicNeedLevel,
  relicRewardNeedKey,
  type RelicNeedLevel,
} from "../../../config/shared/relicNeed.js";
import type { RelicSortMode } from "../../../config/shared/relicPlannerView.js";
import type { RelicDatabase, RelicGroup, RelicQuality, RelicReward } from "../../types/relics.js";
import type { VaultTraderInventoryItem, WorldState } from "../../types/world.js";
import { relicGroupForUniqueName } from "./relicInventory.js";

export function effectiveRelicSortMode(mode: RelicSortMode, hasNeedData: boolean): RelicSortMode {
  return mode === "need" && !hasNeedData ? "tier" : mode;
}

export { formatNeedChance } from "../../../config/shared/relicNeed.js";

function varziaRelicKeys(
  db: RelicDatabase,
  inventory: readonly VaultTraderInventoryItem[] = [],
): Set<string> {
  const keys = new Set<string>();
  for (const { uniqueName } of inventory) {
    if (!uniqueName) continue;
    const group = relicGroupForUniqueName(db, uniqueName);
    if (group) keys.add(group.key);
  }
  return keys;
}

export function varziaRelicKeysFromWorldState(
  db: RelicDatabase,
  worldState: WorldState | null,
): Set<string> | null {
  const vaultTrader = worldState?.vaultTrader;
  if (!vaultTrader) return null;
  return varziaRelicKeys(db, vaultTrader.inventory);
}

interface GroupNeed {
  keys: Set<string>;
  level: RelicNeedLevel | null;
}

export function relicNeedMetrics(
  group: RelicGroup,
  quality: RelicQuality | null,
  need: GroupNeed | undefined,
  squadSize: number,
): { needLevel: RelicNeedLevel | null; needChance: number | null } {
  const rewards = quality && group.qualities[quality]?.rewards;
  if (!need?.level || !rewards) return { needLevel: null, needChance: null };

  const chance = needChance(
    rewards,
    (reward) => need.keys.has(relicRewardNeedKey(reward)),
    squadSize,
  );
  return { needLevel: chance == null ? null : need.level, needChance: chance };
}

export function buildRelicNeeds(
  groups: readonly RelicGroup[],
  isNeeded: (reward: RelicReward) => boolean,
  varziaKeys: ReadonlySet<string>,
): Map<string, GroupNeed> {
  // Resurgence relics have no mission drops, so the database marks them vaulted.
  const isAvailable = (group: RelicGroup) => !group.vaulted || varziaKeys.has(group.key);
  const available = availableRewardKeys(groups, isAvailable);
  const needs = new Map<string, GroupNeed>();
  for (const group of groups) {
    const keys = new Set<string>();
    for (const quality of Object.values(group.qualities)) {
      if (!quality) continue;
      for (const reward of quality.rewards) {
        const key = relicRewardNeedKey(reward);
        if (!keys.has(key) && isNeeded(reward)) keys.add(key);
      }
    }
    needs.set(group.key, { keys, level: relicNeedLevel(isAvailable(group), keys, available) });
  }
  return needs;
}
