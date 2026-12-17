import type { SyndicateMeta } from "../../../config/shared/syndicateTypes.js";
import { aggregateComponentOwnership } from "../../../config/shared/componentOwnership.js";
import { storeItemPath } from "../../../config/shared/itemPath.js";
import {
  currentRotationIndex,
  nextRotationAt,
} from "../../../config/shared/syndicateVendorRotation.js";
import type {
  SyndicateOffering,
  SyndicateOfferingCategory,
  SyndicateTradeIn,
  SyndicateVendor,
  SyndicateVendorGroup,
  SyndicateWikiData,
  SyndicateWikiEntry,
  SyndicateWikiRank,
  VendorCadence,
} from "../../../config/shared/syndicateWikiTypes.js";
import type { ItemDbEntry, RawInventoryData, RawInventoryEntry } from "../../types/inventory.js";
import { DAY_MS, formatNumber, nextDailyResetUtc } from "../format.js";
import { en, type MessageKey } from "../../i18n/en.js";
import { alignedPoolStrip, buildSyndicateCard, displayRankTitle } from "./overview.js";
import { planSteps, syndicateStatus, type RankUpStep, type SyndicateStatus } from "./rankup.js";

export type DetailSection = "overview" | "ranks" | "offerings" | "vendor";

export function earningKey(entry: Pick<SyndicateWikiEntry, "tag" | "kind">): MessageKey {
  const key = `syndicates.earn.${entry.tag}`;
  return key in en ? (key as MessageKey) : `syndicates.earn.kind.${entry.kind}`;
}

export function detailSections(
  entry: SyndicateWikiEntry,
  vendors: readonly SyndicateVendor[],
): DetailSection[] {
  // Ranks includes the rankless explainer. Omit empty catalogues even with a vendor.
  const sections: DetailSection[] = ["overview", "ranks"];
  if (entry.offerings.length) sections.push("offerings");
  if (vendors.some((vendor) => vendor.syndicateTag === entry.tag)) sections.push("vendor");
  return sections;
}

export function isRankReached(level: number, playerRank: number | null): boolean {
  return playerRank !== null && playerRank >= 0 && level >= 0 && level <= playerRank;
}

export function paidCostParts(
  step: Pick<RankUpStep, "credits" | "items">,
  currencyLabel: string,
  db: Record<string, Pick<ItemDbEntry, "displayName">>,
): { amount: number; label: string; itemType: string | null }[] {
  const parts = step.items.map(({ count, itemType, name }) => ({
    amount: count,
    label: db[itemType]?.displayName ?? name,
    itemType,
  }));
  if (step.credits <= 0) return parts;
  return [{ amount: step.credits, label: currencyLabel, itemType: null }, ...parts];
}

export function paidCostText(
  step: Pick<RankUpStep, "credits" | "items">,
  currencyLabel: string,
  db: Record<string, Pick<ItemDbEntry, "displayName">>,
  locale: string,
): string | null {
  const parts = paidCostParts(step, currencyLabel, db);
  if (parts.length === 0) return null;
  return parts.map(({ amount, label }) => `${formatNumber(amount, locale)} ${label}`).join(", ");
}

export function groupRanks(rows: ReturnType<typeof rankLadder>, current: number | null) {
  return {
    ladder: rows.filter(({ rank }) => rank.level >= 0),
    negative: rows.filter(({ rank }) => rank.level < 0),
    negativeOpen: current !== null && current < 0,
  };
}

export function rankLadder(
  entry: SyndicateWikiEntry,
  meta: SyndicateMeta | undefined,
  inv: RawInventoryData | null,
  goal: number | undefined,
) {
  const ranks = [...entry.ranks];
  if (entry.kind === "aligned" && !ranks.some((rank) => rank.level === 0)) {
    ranks.push({
      level: 0,
      title: "",
      minStanding: null,
      maxStanding: null,
      perks: null,
      sigilUrl: null,
      sigilFallbackUrl: null,
    });
  }
  ranks.sort((a, b) => a.level - b.level);

  const status: SyndicateStatus | null = meta && inv ? syndicateStatus(inv, meta) : null;
  const floor = Math.min(0, ranks[0]?.level ?? 0);
  // Price past ranks from before the player joined so rank 1 includes initiation.
  const history: RankUpStep[] =
    meta && floor < (status?.level ?? 0)
      ? planSteps(
          {
            Affiliations: [{ Tag: meta.tag, Title: floor, Initiated: false }],
          },
          meta,
          status?.level ?? 0,
        )
      : [];
  const future = meta ? planSteps(inv, meta, ranks[ranks.length - 1]?.level ?? 0) : [];

  return ranks.map((rank, index) => {
    const { level, minStanding, maxStanding } = rank;
    // Positive ranks cost the previous band's width. Neutral starts at
    // zero for display. Negative bands run up to zero from below.
    const start = level < 0 ? maxStanding : level === 1 ? 0 : ranks[index - 1]?.minStanding;
    const threshold =
      entry.kind === "milestone" || level === 0 || minStanding === null || start == null
        ? null
        : minStanding - start;
    const next = future.find((row) => row.level === level);
    const upcoming = !!next && !!status;
    return {
      rank,
      threshold,
      // Neutral's sacrifice is only relevant while recovering from a negative rank.
      step: next ?? (level === 0 ? undefined : history.find((row) => row.level === level)),
      planned: upcoming && goal != null && level <= goal,
      targetable: upcoming && level > 0,
    };
  });
}

interface OfferingFilters {
  query: string;
  /** null selects unrestricted items, distinct from a numeric rank zero. */
  rank: number | null | "all";
  type: SyndicateOfferingCategory | "all";
  hideOwned: boolean;
  isOwned: (item: SyndicateOffering) => boolean;
}

export function filterOfferings(
  offerings: readonly SyndicateOffering[],
  { query, rank, type, hideOwned, isOwned }: OfferingFilters,
) {
  const search = query.trim().toLowerCase();
  return offerings.filter(
    (item) =>
      (rank === "all" || item.requiredRank === rank) &&
      (type === "all" || item.category === type) &&
      item.name.toLowerCase().includes(search) &&
      (!hideOwned || !isOwned(item)),
  );
}

export function offeringTypeCounts(offerings: readonly SyndicateOffering[]) {
  const counts: Partial<Record<SyndicateOfferingCategory, number>> = {};
  for (const { category } of offerings) counts[category] = (counts[category] ?? 0) + 1;
  return counts;
}

export function groupOfferingsByRank(
  offerings: readonly SyndicateOffering[],
  ranks: readonly SyndicateWikiRank[],
  playerRank: number | null,
  locale = "en",
) {
  const groups = new Map<number | null, SyndicateOffering[]>();
  for (const item of offerings) {
    // Simaris has no ladder, even when the export supplies a required level.
    const rank = ranks.length ? item.requiredRank : null;
    const items = groups.get(rank);
    if (items) items.push(item);
    else groups.set(rank, [item]);
  }
  return Array.from(groups, ([rank, items]) => {
    const title = ranks.find((row) => row.level === rank)?.title;
    return {
      rank,
      title: title ? displayRankTitle(title, locale) : null,
      locked: rank !== null && playerRank !== null && playerRank < rank,
      items,
    };
  }).sort((a, b) => (a.rank ?? -Infinity) - (b.rank ?? -Infinity));
}

// Each inventory refresh supplies a new snapshot. Share the index across all rows.
const ownership = new WeakMap<RawInventoryData, Map<string, number>>();

export function ownedCount(inv: RawInventoryData | null, itemType: string): number {
  if (!inv) return 0;
  let counts = ownership.get(inv);
  if (!counts) {
    counts = aggregateComponentOwnership(inv);
    // Additional Baro-style collections need quantities, not just set membership.
    for (const key of ["RawUpgrades", "Upgrades", "FlavourItems", "LevelKeys", "Arcanes"]) {
      const rows = inv[key];
      if (!Array.isArray(rows)) continue;
      for (const row of rows as RawInventoryEntry[]) {
        const type = row?.ItemType;
        const count = row?.ItemCount ?? row?.Count ?? 1;
        if (typeof type !== "string" || !type) continue;
        if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) continue;
        counts.set(type, (counts.get(type) ?? 0) + count);
      }
    }
    ownership.set(inv, counts);
  }
  return counts.get(storeItemPath(itemType)) ?? 0;
}

export function isOwned(
  inv: RawInventoryData | null,
  offering: Pick<SyndicateOffering, "itemType" | "storeItem">,
) {
  return ownedCount(inv, offering.itemType || offering.storeItem) > 0;
}

export function tradeInRows(tradeIns: readonly SyndicateTradeIn[], inv: RawInventoryData | null) {
  return tradeIns.map((item) => {
    const owned = inv ? ownedCount(inv, item.itemType) : null;
    return { ...item, owned, worth: owned === null ? null : owned * item.standing };
  });
}

export function tradeInTotal(rows: readonly { worth: number | null }[]) {
  let total = 0;
  for (const { worth } of rows) {
    if (worth === null) return null;
    total += worth;
  }
  return rows.length ? total : null;
}

export function dailyCapInfo(
  entry: SyndicateWikiEntry,
  inv: RawInventoryData | null,
  nowMs: number,
  mtime: number | null = null,
) {
  if (!entry.dailyField) return null;
  const shared = entry.dailyField === "DailyAffiliation";
  const pool = shared
    ? alignedPoolStrip(inv, nowMs, mtime)
    : buildSyndicateCard(entry, inv, nowMs, { mtime }).daily;
  return {
    shared,
    cap: pool?.cap ?? null,
    remaining: pool?.remaining ?? null,
    resetAt: nextDailyResetUtc(new Date(nowMs)).getTime(),
  };
}

type VendorBlock = Omit<SyndicateVendor, "groups"> & {
  groups: (SyndicateVendorGroup & { key: string })[];
};

export function vendorsFor(data: Pick<SyndicateWikiData, "vendors">, tag: string) {
  const blocks = new Map<string, VendorBlock>();
  for (const vendor of data.vendors) {
    if (vendor.syndicateTag !== tag) continue;
    let block = blocks.get(vendor.name);
    if (!block) {
      block = { ...vendor, groups: [] };
      blocks.set(vendor.name, block);
    }
    block.live ||= vendor.live;
    for (const group of vendor.groups) {
      // Group IDs are local to a manifest. Keep them for hooks and key rows by schedule.
      const { cadence } = group;
      const key = cadence.kind === "static" ? "static" : `${cadence.periodHours}:${cadence.anchor}`;
      const existing = block.groups.find((candidate) => candidate.key === key);
      if (!existing) {
        block.groups.push({ ...group, key, items: [...group.items] });
        continue;
      }
      existing.items.push(...group.items);
      if (existing.live && group.live) {
        existing.live = {
          until: existing.live.until < group.live.until ? existing.live.until : group.live.until,
          storeItems: [...existing.live.storeItems, ...group.live.storeItems],
        };
      } else if (group.live) existing.live = group.live;
      existing.offeredPerCycle =
        existing.offeredPerCycle === null || group.offeredPerCycle === null
          ? null
          : existing.offeredPerCycle + group.offeredPerCycle;
    }
  }
  return [...blocks.values()];
}

/** Offers on sale now and the rest of the pool, or null once DE's answer has expired. */
export function vendorLiveStock({ items, live }: SyndicateVendorGroup, nowMs: number) {
  if (!live || !(nowMs < Date.parse(live.until))) return null;
  const onSale = new Set(live.storeItems);
  return {
    onSale: items.filter((item) => onSale.has(item.storeItem)),
    rest: items.filter((item) => !onSale.has(item.storeItem)),
  };
}

export function vendorLiveNow(vendor: Pick<SyndicateVendor, "groups">, nowMs: number) {
  return vendor.groups.some((group) => vendorLiveStock(group, nowMs)?.onSale.length);
}

export function vendorCurrencies(vendor: SyndicateVendor) {
  const prices = vendor.groups.flatMap((group) => group.items.flatMap((item) => item.prices));
  return [...new Map(prices.map((price) => [price.itemType, price])).values()];
}

/** Whether any stock rotates, so the listed offers are more than what is on sale now. */
export function vendorRotates(vendor: Pick<SyndicateVendor, "groups">) {
  return vendor.groups.some((group) => group.cadence.kind === "rotating");
}

export function vendorCycleCount({ cadence, offeredPerCycle, items }: SyndicateVendorGroup) {
  return cadence.kind === "rotating" && offeredPerCycle !== null && offeredPerCycle < items.length
    ? offeredPerCycle
    : null;
}

export function vendorGroupTiming(cadence: VendorCadence, nowMs: number) {
  if (cadence.kind === "static") return { kind: "static" } as const;
  return {
    kind: "rotating",
    periodHours: cadence.periodHours,
    cycle: currentRotationIndex(cadence, nowMs),
    nextAt: nextRotationAt(cadence, nowMs),
  } as const;
}

export function cadenceLabel(cadence: VendorCadence) {
  if (cadence.kind === "static") return { kind: "static" } as const;
  const { periodHours, anchor } = cadence;
  const start = anchor ? new Date(anchor) : null;
  if (periodHours === 168 && start?.getUTCDay() === 1 && start.getTime() % DAY_MS === 0)
    return { kind: "weekly" } as const;
  if (periodHours === 24) return { kind: "daily" } as const;
  return { kind: "hours", periodHours } as const;
}

const steel = "SteelMeridianSyndicate";
const arbiters = "ArbitersSyndicate";
const suda = "CephalonSudaSyndicate";
const perrin = "PerrinSyndicate";
const veil = "RedVeilSyndicate";
const loka = "NewLokaSyndicate";

const alignments = new Map([
  [steel, { allied: veil, opposed: loka, enemy: perrin }],
  [arbiters, { allied: suda, opposed: perrin, enemy: veil }],
  [suda, { allied: arbiters, opposed: veil, enemy: loka }],
  [perrin, { allied: loka, opposed: arbiters, enemy: steel }],
  [veil, { allied: steel, opposed: suda, enemy: arbiters }],
  [loka, { allied: perrin, opposed: steel, enemy: suda }],
]);

export function alignmentOf(tag: string) {
  return alignments.get(tag) ?? null;
}

// Mods, Arcanes and Resources reuse the app's existing labels (the i18n tests forbid twins).
export const OFFERING_CATEGORY_LABELS: Record<SyndicateOfferingCategory, MessageKey> = {
  mods: "inventory.tab.mods",
  arcanes: "inventory.tab.arcanes",
  weapons: "syndicates.category.weapons",
  blueprints: "syndicates.category.blueprints",
  cosmetics: "syndicates.category.cosmetics",
  gear: "syndicates.category.gear",
  resources: "nav.resources",
  other: "syndicates.category.other",
};
