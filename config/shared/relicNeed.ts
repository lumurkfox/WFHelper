export type RelicNeedLevel = "vaultOnly" | "alsoUnvaulted" | "farmable";

const NEED_RANK: Record<RelicNeedLevel, number> = {
  vaultOnly: 3,
  alsoUnvaulted: 2,
  farmable: 1,
};

export function relicNeedRank(level: RelicNeedLevel | null): number {
  return level == null ? 0 : NEED_RANK[level];
}

interface RewardIdentity {
  uniqueName?: string | null;
  name: string;
}

/** Both relic databases keep the English name when the item path is missing. */
export function relicRewardNeedKey(reward: RewardIdentity): string {
  return reward.uniqueName?.trim() || reward.name.trim();
}

/** A single roll drops one reward. A squad misses only if every roll misses. */
export function needChance<T extends { chance: number }>(
  rewards: readonly T[],
  isNeeded: (reward: T) => boolean,
  squadSize: number,
): number | null {
  let percent: number | null = null;
  for (const reward of rewards) {
    if (isNeeded(reward)) percent = (percent ?? 0) + reward.chance;
  }
  if (percent == null) return null;
  const p = Math.min(1, percent / 100);
  return 1 - (1 - p) ** Math.max(1, squadSize);
}

export function formatNeedChance(chance: number): string {
  if (chance < 0.005) return "<1%";
  return chance === 1 ? "100%" : Math.min(99, Math.round(chance * 100)) + "%";
}

interface RewardGroup {
  qualities: Record<string, { rewards: readonly RewardIdentity[] } | undefined>;
}

/** The caller includes current Varzia stock alongside unvaulted relics. */
export function availableRewardKeys<T extends RewardGroup>(
  groups: Iterable<T>,
  isAvailable: (group: T) => boolean,
): Set<string> {
  const keys = new Set<string>();
  for (const group of groups) {
    if (!isAvailable(group)) continue;
    for (const quality of Object.values(group.qualities)) {
      if (!quality) continue;
      for (const reward of quality.rewards) keys.add(relicRewardNeedKey(reward));
    }
  }
  return keys;
}

/** A single vault-only part outranks any number of farmable parts. */
export function relicNeedLevel(
  relicAvailable: boolean,
  neededKeys: Iterable<string>,
  available: ReadonlySet<string>,
): RelicNeedLevel | null {
  let level: RelicNeedLevel | null = null;
  for (const key of neededKeys) {
    if (relicAvailable) return "farmable";
    if (!available.has(key)) return "vaultOnly";
    level = "alsoUnvaulted";
  }
  return level;
}
