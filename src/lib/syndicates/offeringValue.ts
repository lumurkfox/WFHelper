import { storeItemPath } from "../../../config/shared/itemPath.js";
import { isRankedGroup } from "../../../config/shared/numeric.js";
import { isWfmExcludedSlug } from "../../../config/shared/wfmExclusions.js";
import { rankZeroOrBarePrice, rendererPriceCacheKey } from "../../../config/shared/wfmCacheKeys.js";
import type {
  SyndicateOffering,
  SyndicateVendorItem,
} from "../../../config/shared/syndicateWikiTypes.js";
import type { ItemDbEntry } from "../../types/inventory.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import {
  buildBaseInventoryItems,
  shouldHydrateMetrics,
  type InventoryBaseItem,
} from "../inventoryMarket.js";
import { deriveGroup, isCatalogTradable, resolveItem } from "../inventory/itemClassification.js";
import { normalizeRank } from "../inventory/rankExtraction.js";
import { gameRefKey, marketGameRefSet } from "../marketNaming.js";
import { buildParsedItemFromDb } from "../parsedItemFromDb.js";

export type OfferingSort = "rank" | "plat" | "platPerStanding";

/** Order of the toolbar control; also the allow-list a saved choice degrades from. */
export const OFFERING_SORTS: readonly OfferingSort[] = ["rank", "plat", "platPerStanding"];

type PricedItem = SyndicateOffering | SyndicateVendorItem;

/** What a row shows for the market value of the item it sells. */
export interface OfferingValue {
  /** Platinum for what one purchase delivers, null while unknown. */
  plat: number | null;
  /** Platinum per thousand standing spent, null without a price or a standing cost. */
  perThousand: number | null;
  /** The price cache has not loaded yet, so the row shows a placeholder rather than a dash. */
  loading: boolean;
}

export function offeringKey(item: Pick<PricedItem, "itemType" | "storeItem">): string {
  return storeItemPath(item.itemType || item.storeItem);
}

/** Platinum earned per 1,000 standing spent; undefined when the cost is zero or unknown. */
export function platPerThousandStanding(
  plat: number | null | undefined,
  standingCost: number | null | undefined,
): number | undefined {
  if (plat == null || !Number.isFinite(plat)) return undefined;
  if (standingCost == null || !Number.isFinite(standingCost) || standingCost <= 0) return undefined;
  return (plat / standingCost) * 1000;
}

function sortKey(value: OfferingValue | undefined, sort: OfferingSort): number | null {
  if (sort === "plat") return value?.plat ?? null;
  if (sort === "platPerStanding") return value?.perThousand ?? null;
  return null;
}

/**
 * Highest value first, after the priced ones come the items without a value.
 * Unpriced items and equal values are ordered by required rank, lowest first
 * and "no rank" before rank 0, then by their incoming (export) order.
 * "rank" returns the order untouched.
 */
export function sortOfferingsByValue<T>(
  items: readonly T[],
  sort: OfferingSort,
  valueOf: (item: T) => OfferingValue | undefined,
  rankOf: (item: T) => number | null | undefined = () => null,
): T[] {
  if (sort === "rank") return [...items];
  const decorated = items.map((item, index) => ({
    item,
    index,
    key: sortKey(valueOf(item), sort),
    rank: rankOf(item) ?? -1,
  }));
  decorated.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key !== b.key) return a.key === null ? 1 : -1;
    } else if (a.key !== b.key) {
      return b.key - a.key;
    }
    return a.rank - b.rank || a.index - b.index;
  });
  return decorated.map(({ item }) => item);
}

/**
 * The inventory's own market rows for what the syndicate sells, so the Inventory's
 * resolution gives their slug, group and tradability. Items the item database
 * does not know have no way to be priced and are left out.
 */
export function offeringMarketItems(
  items: readonly PricedItem[],
  db: Record<string, ItemDbEntry>,
  wfmLookup: WfmItemsLookup,
): InventoryBaseItem[] {
  const noOwnership = new Map<string, number>();
  // The catalog's own game references, as the Inventory reads them.
  const marketGameRefs = marketGameRefSet(wfmLookup);
  const parsed = [];
  const seen = new Set<string>();
  for (const item of items) {
    const path = offeringKey(item);
    const entry = db[path];
    if (!entry?.name || seen.has(path)) continue;
    seen.add(path);

    const resolved = resolveItem(path, db);
    let group = deriveGroup("", path, entry, resolved);
    if (group === "misc" && "category" in item && isRankedGroup(item.category))
      group = item.category as "mods" | "arcanes";
    const { maxRank } = normalizeRank({}, group, entry);
    const marketListed = marketGameRefs.has(gameRefKey(path));
    parsed.push({
      ...buildParsedItemFromDb(path, entry, noOwnership),
      inventoryGroup: group,
      maxRank,
      amount: 0,
      inventoryKey: path,
      // The same rule as the Inventory: the catalog decides for recipe paths.
      tradable: isCatalogTradable({
        internalName: path,
        group,
        marketListed,
        catalogLoaded: marketGameRefs.size > 0,
        fallback: entry.tradable ?? resolved.isPrime ?? false,
      }),
    });
  }
  return buildBaseInventoryItems(parsed, "everything", wfmLookup, {}, {});
}

/**
 * The cached median for a market row, from the renderer's price cache: the rank-0
 * listing is what a purchase delivers, so a mod or arcane never falls back to its
 * max-rank price; the snapshot's bare slug stands in for a missing rank-0 key, as
 * it holds the rank-0 price for a ranked slug. Unranked items are priced under
 * their bare slug.
 */
export function cachedRankZeroPrice(
  row: Pick<InventoryBaseItem, "marketSlug" | "inventoryGroup">,
  priceOf: (cacheKey: string) => number | null,
): number | null {
  if (!row.marketSlug) return null;
  if (isRankedGroup(row.inventoryGroup)) return rankZeroOrBarePrice(row.marketSlug, priceOf);
  return (
    priceOf(rendererPriceCacheKey(row.marketSlug, null)) ??
    priceOf(rendererPriceCacheKey(row.marketSlug, 0))
  );
}

/** What the price cache offers the value mapping. */
export interface OfferingPriceSource {
  /** The startup price cache has finished loading; until then a row is a placeholder. */
  loaded: boolean;
  /** Median for a renderer price cache key; null when nothing usable is cached. */
  priceOf: (cacheKey: string) => number | null;
}

/** Value of every priced item by offering key; an item absent from the map has no market. */
export function offeringValues(
  items: readonly PricedItem[],
  rows: readonly InventoryBaseItem[],
  source: OfferingPriceSource,
): Map<string, OfferingValue> {
  const priced = new Map<string, InventoryBaseItem>();
  for (const row of rows) {
    // Captura scenes and the like are not on the market, so there is nothing to value.
    if (isWfmExcludedSlug(row.marketSlug)) continue;
    if (shouldHydrateMetrics(row)) priced.set(row.uniqueName ?? row.internalName, row);
  }

  const values = new Map<string, OfferingValue>();
  for (const item of items) {
    const key = offeringKey(item);
    const row = priced.get(key);
    if (values.has(key) || !row) continue;
    const unit = cachedRankZeroPrice(row, source.priceOf);
    const quantity = "quantity" in item && item.quantity > 0 ? item.quantity : 1;
    const plat = unit === null ? null : unit * quantity;
    values.set(key, {
      plat,
      perThousand: platPerThousandStanding(plat, item.standingCost) ?? null,
      loading: plat === null && !source.loaded,
    });
  }
  return values;
}

export function formatPerThousand(value: number, locale = "en"): string {
  return value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Same rule as the rank groups: Simaris has no ladder, so nothing on it is locked. */
export function isOfferingLocked(
  requiredRank: number | null,
  hasLadder: boolean,
  playerRank: number | null,
): boolean {
  return hasLadder && requiredRank !== null && playerRank !== null && playerRank < requiredRank;
}
