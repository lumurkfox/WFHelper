import { componentUniqueNameAliases } from "../../../config/shared/componentNames.js";
import { relicRewardNeedKey } from "../../../config/shared/relicNeed.js";
import {
  DEFAULT_RELIC_PLANNER_FILTERS,
  relicQualityForMode,
  selectRelicPlannerRows,
} from "../../../config/shared/relicPlannerView.js";
import { isConsumableRelicReward } from "../../../config/shared/relicRewardKinds.js";
import type { DropInfo } from "../../types/inventory.js";
import type { OwnedCounts, RelicDatabase, RelicGroup, RelicQuality } from "../../types/relics.js";
import { missingOnly, type PlannedItem } from "../masteryPlanner.js";
import { QUALITY_MODES } from "./relicConstants.js";
import { withRelicDbSources } from "./relicDropSources.js";
import { ownedRelicQualities, relicGroupForDisplayName } from "./relicInventory.js";
import { buildRelicNeeds, relicNeedMetrics } from "./relicNeed.js";
import type { RewardNeedContext } from "./rewardNeed.js";

interface Target {
  item: PlannedItem;
  part: PlannedItem["components"][number];
}

interface Row extends ReturnType<typeof relicNeedMetrics> {
  group: RelicGroup;
  quality: RelicQuality;
  parts: Target[];
  partCount: number;
}

type OwnedRow = Row & { copies: ReturnType<typeof ownedRelicQualities> };

function groupByEra<T extends Row>(rows: T[]) {
  const sortable = rows.map((row) => ({
    row,
    tier: row.group.tier,
    name: row.group.name,
    needLevel: row.needLevel,
    needChance: row.needChance,
    vaulted: !!row.group.vaulted,
    ownedCount: 0,
    ownedTotal: 0,
    plat: null,
    goldPlat: null,
    ducat: null,
    ratio: null,
  }));
  const hooks = { matchesSearch: () => true, hasNeededReward: () => true };
  const eras = new Map<string, T[]>();
  const defaults = DEFAULT_RELIC_PLANNER_FILTERS;
  for (const { tier } of selectRelicPlannerRows(sortable, defaults, hooks)) {
    if (!eras.has(tier)) eras.set(tier, []);
  }
  const sorted = selectRelicPlannerRows(
    sortable,
    { ...defaults, sortMode: "need", sortDirection: "desc" },
    hooks,
  );
  for (const { tier, row } of sorted) eras.get(tier)?.push(row);
  return Array.from(eras, ([era, rows]) => ({ era, rows }));
}

type DropLookup = (part: Target["part"], item: PlannedItem) => readonly DropInfo[];

function targetsByReward(
  items: readonly PlannedItem[],
  db: RelicDatabase,
  ctx: RewardNeedContext,
  dropsFor: DropLookup,
) {
  const nonRelicParts: (Target & { sources: DropInfo[]; more: number })[] = [];
  const targets = new Map<string, Set<Target>>();
  const isRelicDrop = (drop: DropInfo) =>
    drop.type === "Relic" ||
    drop.type === "relic" ||
    /\bRelic\b/i.test(drop.location) ||
    relicGroupForDisplayName(db, drop.location) !== null;

  for (const item of items) {
    if (ctx.mastery.get(item.uniqueName) === "mastered") continue;
    for (const part of missingOnly(item.components)) {
      if (isConsumableRelicReward(part)) continue;
      // Supply only the English name so bundled drop lists don't suppress indexed hits.
      const names = { [part.uniqueName]: { name: part.name } };
      const target = { item, part };
      const rewards = withRelicDbSources([], part.uniqueName, names, db);
      if (!rewards.length) {
        const partDrops = dropsFor(part, item);
        if (partDrops.some(isRelicDrop)) continue;
        const drops = partDrops
          .filter((drop) => drop.location.trim() && !isRelicDrop(drop))
          .sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0));
        const sources = drops.slice(0, 3);
        nonRelicParts.push({ ...target, sources, more: drops.length - sources.length });
      }
      for (const { type } of rewards) {
        if (typeof type !== "string" || !/\bprime\b/i.test(type)) continue;
        const matches = targets.get(type) ?? new Set<Target>();
        matches.add(target);
        targets.set(type, matches);
      }
    }
  }
  return { targets, nonRelicParts };
}

export function buildCrackingPlan(
  items: readonly PlannedItem[],
  db: RelicDatabase,
  counts: OwnedCounts | null,
  ctx: RewardNeedContext,
  dropsFor: DropLookup,
  varziaKeys: ReadonlySet<string> = new Set(),
  squadSize = 1,
) {
  const owned: OwnedRow[] = [];
  const notOwned: Row[] = [];
  const { targets, nonRelicParts } = targetsByReward(items, db, ctx, dropsFor);
  const byKey = new Map<string, Set<Target>>();
  const groups = targets.size ? Object.values(db.groups) : [];
  const needs = buildRelicNeeds(
    groups,
    (reward) => {
      const matches = targets.get(reward.name);
      if (!matches || isConsumableRelicReward(reward)) return false;
      const uniqueName = ctx.uniqueNameOf(reward);
      if (
        uniqueName &&
        componentUniqueNameAliases(uniqueName).some(
          (alias) => ctx.mastery.get(alias) === "mastered",
        )
      ) {
        return false;
      }
      byKey.set(relicRewardNeedKey(reward), matches);
      return true;
    },
    varziaKeys,
  );

  for (const group of groups) {
    const need = needs.get(group.key);
    if (!need?.level || counts === null) continue;
    const parts = new Set<Target>();
    for (const key of need.keys) {
      for (const target of byKey.get(key) ?? []) parts.add(target);
    }
    const copies = ownedRelicQualities(counts, group.key);
    const preferred = relicQualityForMode("owned", counts[group.key]);
    const quality =
      preferred && group.qualities[preferred]
        ? preferred
        : QUALITY_MODES.find((grade) => group.qualities[grade]);
    if (!quality) continue;
    const row = {
      group,
      quality,
      parts: [...parts],
      partCount: new Set([...parts].map(({ part }) => part.uniqueName)).size,
      ...relicNeedMetrics(group, quality, need, squadSize),
    };
    if (copies.length) owned.push({ ...row, copies });
    else notOwned.push(row);
  }

  return {
    nonRelicParts,
    hasPins: items.length > 0,
    hasMissingRelicParts: byKey.size > 0,
    inventoryLoaded: counts !== null,
    owned: groupByEra(owned),
    notOwned: groupByEra(notOwned),
  };
}
