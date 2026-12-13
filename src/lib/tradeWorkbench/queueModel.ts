import {
  buildSafetyContext,
  reservableParts,
  safeToList,
  safetyKeyFor,
  type InventorySafetySettings,
  type SafetyContext,
  type SafetyReservation,
  type SafetyVerdict,
} from "../inventory/safetyRules.js";
import { getLookupByGameRef, getLookupByName } from "../inventoryMarket.js";
import { relicQualityForItem } from "../marketOrderInventory.js";
import {
  NO_PLAT_RANGE,
  platRangeActive,
  withinPlatRange,
  type PlatRange,
} from "../market/platRange.js";
import {
  suggestPrice,
  type DampingRule,
  type MedianReference,
  type PriceSuggestion,
  type PricingListing,
  type StrategyConfig,
} from "./pricingStrategies.js";
import { isRankedGroup } from "../../../config/shared/numeric.js";
import {
  WORKBENCH_MAX_ROWS_PER_RUN,
  type WorkbenchPlan,
  type WorkbenchPlanRow,
  type WorkbenchSafetySnapshot,
} from "../../../config/shared/tradeWorkbenchTypes.js";
import { isWfmExcludedSlug } from "../../../config/shared/wfmExclusions.js";
import {
  isActiveOrderStatus,
  listingUnitPrice,
  normalizePerTrade,
  normalizeSubtype,
} from "../../../config/shared/wfmOrders.js";
import type { ItemDbEntry, MasteryData, ParsedItem } from "../../types/inventory.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import type { WfmOrder } from "../../types/market.js";

export const DEFAULT_SALES_FLOOR_PERCENT = 60;

export function pricingLoadsPending(loads: {
  medianLoads: number;
  salesLoads: number;
  awaitingSales: number;
  applyPending: boolean;
  marketLoading: boolean;
  inputsInvalid: boolean;
}): boolean {
  return (
    loads.medianLoads > 0 ||
    loads.salesLoads > 0 ||
    loads.awaitingSales > 0 ||
    loads.applyPending ||
    loads.marketLoading ||
    loads.inputsInvalid
  );
}

type WorkbenchQueueWarning =
  | "no-listing-data"
  | "low-liquidity"
  | "no-price"
  | "below-sales"
  | "override-needed"
  | "fully-protected";

interface WorkbenchMarketInfo {
  lowestSell: number | null;
  highestBuy: number | null;
  activeSellers: number;
  spread: number | null;
}

export interface WorkbenchQueueRow {
  rowId: string;
  item: ParsedItem;
  itemName: string;
  slug: string;
  rank: number | null;
  /** WFM subtype (relic refinement); null for items without one. */
  subtype: string | null;
  verdict: SafetyVerdict;
  quantity: number;
  quantityEdited: boolean;
  overrideAcknowledged: boolean;
  overrideAcknowledgedAt: number | null;
  selected: boolean;
  existingOrder: { id: string; platinum: number; quantity: number; perTrade: number } | null;
  market: WorkbenchMarketInfo | null;
  sellBook: readonly PricingListing[] | null;
  /** 48h volume-weighted average sale price per unit; the price source calls it median. */
  salesMedian48h: number | null;
  salesFloorAcknowledgedPrice: number | null;
  suggestion: PriceSuggestion | null;
  manualPrice: number | null;
}

const RELIC_SUBTYPE_RE = /\b(intact|exceptional|flawless|radiant)\b/i;
/** Relic uniqueNames spell the refinement as a suffix with no separator. */
const RELIC_SUBTYPE_SUFFIX_RE = /(intact|exceptional|flawless|radiant)$/i;

/** The parser types name as string, but odd inventory rows have leaked other
 *  primitives (see 9bdc324f), and one bad row must not throw the queue away. */
function queueItemName(item: ParsedItem): string {
  return typeof item.name === "string" ? item.name : String(item.name ?? "");
}

/** Catalog-confirmed slugs only: a guessed slug cannot resolve to an item id. */
export function resolveQueueSlug(item: ParsedItem, lookup: WfmItemsLookup): string | null {
  const byRef = getLookupByGameRef(item.internalName, lookup);
  if (byRef?.url_name) return byRef.url_name;
  const byName = getLookupByName(queueItemName(item), lookup);
  if (byName?.url_name) return byName.url_name;
  return null;
}

interface SelectionSafetyInput {
  itemDb: Record<string, ItemDbEntry>;
  settings: InventorySafetySettings;
  mastery: MasteryData | null;
  pins: readonly string[];
  /** uniqueName -> owned copies, foundry claims already subtracted. */
  ownership?: ReadonlyMap<string, number>;
  buildingUniqueNames?: ReadonlySet<string>;
}

interface MasteryIndex {
  mastery: MasteryData | null;
  mastered: ReadonlySet<string>;
  owned: ReadonlySet<string>;
}

let masteryIndexCache: MasteryIndex | null = null;

function masteryIndex(mastery: MasteryData | null): MasteryIndex {
  if (masteryIndexCache?.mastery === mastery) return masteryIndexCache;
  const mastered = new Set<string>();
  const owned = new Set<string>();
  for (const item of mastery?.items ?? []) {
    const uniqueName = item.uniqueName || item.internalName;
    if (!uniqueName) continue;
    // Ownership is its own field: mastered gear the player sold is gone.
    if (item.currentlyOwned === true) owned.add(uniqueName);
    if (item.status === "mastered") mastered.add(uniqueName);
  }
  masteryIndexCache = { mastery, mastered, owned };
  return masteryIndexCache;
}

export function buildSelectionSafetyContext(input: SelectionSafetyInput): SafetyContext {
  const { mastered: masteredUniqueNames, owned: ownedUniqueNames } = masteryIndex(input.mastery);

  const pinnedRequirements = new Map<string, number>();
  for (const pin of input.pins) {
    for (const part of reservableParts(input.itemDb, pin)) {
      const uniqueName = part.uniqueName ?? "";
      if (!uniqueName) continue;
      const count = typeof part.itemCount === "number" ? Math.floor(part.itemCount) : 1;
      const need = count > 0 ? count : 1;
      pinnedRequirements.set(uniqueName, (pinnedRequirements.get(uniqueName) ?? 0) + need);
    }
  }

  return buildSafetyContext({
    itemDb: input.itemDb,
    settings: input.settings,
    // No mastery data means every masterable item reads as unmastered, which
    // would reserve the whole account; the rule degrades instead.
    ...(input.mastery ? { masteredUniqueNames } : {}),
    pinnedRequirements,
    ...(input.ownership ? { ownedCounts: input.ownership } : {}),
    ownedUniqueNames,
    ...(input.buildingUniqueNames ? { buildingUniqueNames: input.buildingUniqueNames } : {}),
  });
}

function rowRank(item: ParsedItem): number | null {
  if (!isRankedGroup(item.inventoryGroup)) return null;
  return Number.isFinite(item.rank) ? Math.max(0, Math.floor(item.rank)) : 0;
}

/** Refinement of a relic projection uniqueName, from the relic database. */
type RelicQualityResolver = (uniqueName: string) => string | null;

export function relicSubtypeFor(item: ParsedItem, resolve?: RelicQualityResolver): string | null {
  if (item.inventoryGroup !== "relics") return null;
  const resolved = resolve?.(item.internalName);
  if (resolved) return resolved;
  // The item-DB name is refinement-free ("Axi A1 Relic"), so the uniqueName is
  // the only refinement the row carries while the relic database still loads.
  const match =
    RELIC_SUBTYPE_RE.exec(item.name) ?? RELIC_SUBTYPE_SUFFIX_RE.exec(item.internalName ?? "");
  return match ? match[1].toLowerCase() : relicQualityForItem(item);
}

function defaultRowQuantity(
  verdict: SafetyVerdict,
  existingOrder: WorkbenchQueueRow["existingOrder"],
): number {
  return Math.max(
    0,
    Math.min(verdict.total, verdict.safe, existingOrder?.quantity ?? verdict.safe),
  );
}

export function buildQueueRows(
  items: readonly ParsedItem[],
  context: SafetyContext,
  lookup: WfmItemsLookup,
  relicQuality?: RelicQualityResolver,
): WorkbenchQueueRow[] {
  const rows: WorkbenchQueueRow[] = [];
  for (const item of items) {
    if (item.inventoryGroup === "incomplete_sets") continue;
    const slug = resolveQueueSlug(item, lookup);
    if (!slug || isWfmExcludedSlug(slug)) continue;
    const verdict = safeToList(item, context);
    if (verdict.total <= 0) continue;
    rows.push({
      rowId: `r${rows.length}`,
      item,
      itemName: queueItemName(item),
      slug,
      rank: rowRank(item),
      subtype: relicSubtypeFor(item, relicQuality),
      verdict,
      quantity: defaultRowQuantity(verdict, null),
      quantityEdited: false,
      overrideAcknowledged: false,
      overrideAcknowledgedAt: null,
      selected: false,
      existingOrder: null,
      market: null,
      sellBook: null,
      salesMedian48h: null,
      salesFloorAcknowledgedPrice: null,
      suggestion: null,
      manualPrice: null,
    });
  }
  return rows;
}

/** Mirrors the id `buildBaseInventoryItems` puts on an inventory row. */
export function selectionKeyFor(item: ParsedItem): string {
  const key = item.inventoryKey;
  return typeof key === "string" && key.trim().length > 0 ? key : item.internalName;
}

export function eligibleSelectionKeys(
  items: readonly ParsedItem[],
  context: SafetyContext,
  lookup: WfmItemsLookup,
): Set<string> {
  const keys = new Set<string>();
  for (const row of buildQueueRows(items, context, lookup)) {
    keys.add(selectionKeyFor(row.item));
  }
  return keys;
}

export function buildSelectedQueueRows(
  items: readonly ParsedItem[],
  context: SafetyContext,
  lookup: WfmItemsLookup,
  selection: ReadonlySet<string>,
  relicQuality?: RelicQualityResolver,
): WorkbenchQueueRow[] {
  const picked = items.filter((item) => selection.has(selectionKeyFor(item)));
  return buildQueueRows(picked, context, lookup, relicQuality).map((row) => ({
    ...row,
    selected: true,
  }));
}

function queueRowIdentity(row: WorkbenchQueueRow): string {
  return `${selectionKeyFor(row.item)}::${row.slug}::${row.rank ?? ""}::${row.subtype ?? ""}`;
}

/** The safety verdict is always the fresh one. */
function carryQueueRow(prior: WorkbenchQueueRow, fresh: WorkbenchQueueRow): WorkbenchQueueRow {
  const merged = applyRowQuantity(
    {
      ...fresh,
      quantityEdited: prior.quantityEdited,
      selected: prior.selected,
      market: prior.market,
      sellBook: prior.sellBook,
      salesMedian48h: prior.salesMedian48h,
      salesFloorAcknowledgedPrice:
        prior.salesFloorAcknowledgedPrice === effectivePrice(prior)
          ? prior.salesFloorAcknowledgedPrice
          : null,
      suggestion: prior.suggestion,
      manualPrice: prior.manualPrice,
      overrideAcknowledged: false,
      overrideAcknowledgedAt: null,
    },
    prior.quantityEdited ? prior.quantity : fresh.quantity,
  );
  // An acknowledgement survives only an identical verdict and amount: anything
  // the safety engine re-evaluated has to be consented to again.
  if (!prior.overrideAcknowledged) return merged;
  const same =
    merged.quantity === prior.quantity &&
    merged.verdict.safe === prior.verdict.safe &&
    merged.verdict.total === prior.verdict.total;
  if (!same) return merged;
  return {
    ...merged,
    overrideAcknowledged: true,
    overrideAcknowledgedAt: prior.overrideAcknowledgedAt,
  };
}

export function mergeQueueRows(
  previous: readonly WorkbenchQueueRow[],
  next: readonly WorkbenchQueueRow[],
): WorkbenchQueueRow[] {
  if (previous.length === 0) return [...next];
  const byIdentity = new Map(previous.map((row) => [queueRowIdentity(row), row]));
  return next.map((row) => {
    const prior = byIdentity.get(queueRowIdentity(row));
    return prior ? carryQueueRow(prior, row) : row;
  });
}

export function dropStaleMarketData(
  rows: readonly WorkbenchQueueRow[],
): readonly WorkbenchQueueRow[] {
  return rows.map((row) => ({
    ...row,
    sellBook: null,
    market: null,
    salesMedian48h: null,
    salesFloorAcknowledgedPrice: null,
    suggestion: null,
  }));
}

/** Relic refinements share one slug and carry no rank, so without the subtype
 *  every refinement of a relic would reprice the same order. */
function matchExistingOrder(row: WorkbenchQueueRow, orders: readonly WfmOrder[]): WfmOrder | null {
  const subtype = normalizeSubtype(row.subtype);
  return (
    orders.find(
      (order) =>
        order.orderType === "sell" &&
        order.itemUrlName === row.slug &&
        (row.rank == null || order.modRank === row.rank) &&
        (subtype == null || normalizeSubtype(order.subtype) === subtype),
    ) ?? null
  );
}

function existingOrderOf(
  row: WorkbenchQueueRow,
  myOrders: readonly WfmOrder[],
): WorkbenchQueueRow["existingOrder"] {
  const existing = matchExistingOrder(row, myOrders);
  if (!existing) return null;
  return {
    id: existing.id,
    platinum: existing.platinum,
    quantity: existing.quantity,
    perTrade: normalizePerTrade(existing.perTrade),
  };
}

function attachExistingOrder(
  row: WorkbenchQueueRow,
  myOrders: readonly WfmOrder[],
): WorkbenchQueueRow {
  const existingOrder = existingOrderOf(row, myOrders);
  return {
    ...row,
    existingOrder,
    quantity: row.quantityEdited ? row.quantity : defaultRowQuantity(row.verdict, existingOrder),
  };
}

export function attachExistingOrders(
  rows: readonly WorkbenchQueueRow[],
  myOrders: readonly WfmOrder[],
): WorkbenchQueueRow[] {
  return rows.map((row) => attachExistingOrder(row, myOrders));
}

export function attachMarketData(
  row: WorkbenchQueueRow,
  sellBook: readonly PricingListing[] | null,
  buyBook: readonly PricingListing[] | null,
  myOrders: readonly WfmOrder[],
): WorkbenchQueueRow {
  let market: WorkbenchMarketInfo | null = null;
  if (sellBook) {
    const activeSell = sellBook.filter((entry) => isActiveOrderStatus(entry.status));
    const lowestSell = activeSell.length > 0 ? Math.min(...activeSell.map(listingUnitPrice)) : null;
    const activeBuy = (buyBook ?? []).filter((entry) => isActiveOrderStatus(entry.status));
    const highestBuy = activeBuy.length > 0 ? Math.max(...activeBuy.map(listingUnitPrice)) : null;
    market = {
      lowestSell,
      highestBuy,
      activeSellers: activeSell.length,
      spread: lowestSell != null && highestBuy != null ? lowestSell - highestBuy : null,
    };
  }
  return { ...attachExistingOrder(row, myOrders), sellBook, market };
}

export function rowsNeedingMarketData(rows: readonly WorkbenchQueueRow[]): WorkbenchQueueRow[] {
  return rows.filter((row) => row.selected && row.quantity > 0 && !row.sellBook);
}

export function rowsMissingSalesReference(
  rows: readonly WorkbenchQueueRow[],
  isLoading: (row: WorkbenchQueueRow) => boolean,
): WorkbenchQueueRow[] {
  return rows.filter((row) => row.sellBook && row.salesMedian48h == null && !isLoading(row));
}

export function salesMedianWriteIds(
  loadedIds: Iterable<string>,
  loadTokens: ReadonlyMap<string, Promise<void>>,
  settledToken: Promise<void>,
  closed: boolean,
): ReadonlySet<string> {
  return new Set(closed ? [] : [...loadedIds].filter((id) => loadTokens.get(id) === settledToken));
}

export function rowsNeedingSalesMedianReload(
  rows: readonly WorkbenchQueueRow[],
  settledIds: ReadonlySet<string>,
  isLoading: (row: WorkbenchQueueRow) => boolean,
  stopped: boolean,
  closed: boolean,
): WorkbenchQueueRow[] {
  if (closed || !stopped) return [];
  return rowsMissingSalesReference(
    rows.filter((row) => settledIds.has(row.rowId)),
    isLoading,
  );
}

export async function loadSalesReferencesForApply(
  targets: readonly WorkbenchQueueRow[],
  {
    getCurrentTargets,
    loadTokens,
    load,
    isCancelled,
  }: {
    getCurrentTargets: () => readonly WorkbenchQueueRow[];
    loadTokens: ReadonlyMap<string, Promise<void>>;
    load: (rows: WorkbenchQueueRow[]) => Promise<void>;
    isCancelled: () => boolean;
  },
): Promise<void> {
  const isLoading = (row: WorkbenchQueueRow) => loadTokens.has(row.rowId);
  const pending = new Set(targets.map((row) => loadTokens.get(row.rowId)));
  await Promise.all([...pending, load(targets.filter((row) => !isLoading(row)))]);
  if (isCancelled()) return;
  // A superseded load can start a retry as its tokens clear.
  const currentTargets = getCurrentTargets();
  const retrying = new Set(currentTargets.map((row) => loadTokens.get(row.rowId)));
  await Promise.all([...retrying, load(rowsMissingSalesReference(currentTargets, isLoading))]);
}

interface QueueMarketBook {
  sell: readonly PricingListing[] | null;
  buy: readonly PricingListing[] | null;
}

interface MarketLoadRow {
  rowId: string;
}

interface QueueMarketLoadOptions<T extends MarketLoadRow> {
  fetchBook: (row: T) => Promise<QueueMarketBook | null>;
  onRow: (row: T, book: QueueMarketBook | null) => void;
  minIntervalMs?: number;
  isCancelled?: () => boolean;
  /** Discard an in-flight result if the modal closed before it arrived. */
  isClosed?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface QueueMarketLoadSummary {
  loaded: number;
  failedRowIds: string[];
  cancelled: boolean;
}

/** warframe.market budgets per IP at roughly 2.5 requests/second. */
const MARKET_LOAD_INTERVAL_MS = 400;

function defaultSleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export async function loadQueueMarketData<T extends MarketLoadRow>(
  targets: readonly T[],
  options: QueueMarketLoadOptions<T>,
): Promise<QueueMarketLoadSummary> {
  const interval = options.minIntervalMs ?? MARKET_LOAD_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const wait = options.sleep ?? defaultSleep;
  const summary: QueueMarketLoadSummary = { loaded: 0, failedRowIds: [], cancelled: false };
  let lastStartedAt: number | null = null;

  for (const target of targets) {
    if (options.isCancelled?.()) {
      summary.cancelled = true;
      break;
    }
    if (lastStartedAt != null) {
      const elapsed = now() - lastStartedAt;
      if (elapsed < interval) await wait(interval - elapsed);
      if (options.isCancelled?.()) {
        summary.cancelled = true;
        break;
      }
    }
    lastStartedAt = now();
    const book = await options.fetchBook(target);
    if (options.isClosed?.()) {
      summary.cancelled = true;
      break;
    }
    if (book?.sell) summary.loaded += 1;
    else summary.failedRowIds.push(target.rowId);
    options.onRow(target, book);
  }
  return summary;
}

export function applyStrategy(
  row: WorkbenchQueueRow,
  config: StrategyConfig,
  ownUserName: string | null,
  damping?: DampingRule,
  median: MedianReference | null = null,
): WorkbenchQueueRow {
  if (!row.sellBook) return { ...clearSalesFloorAcknowledgement(row), suggestion: null };
  const suggestion = suggestPrice(
    config,
    {
      sellListings: row.sellBook,
      currentPrice: row.existingOrder?.platinum ?? null,
      ownPerTrade: row.existingOrder?.perTrade ?? 1,
      ownUserName,
      median,
    },
    damping,
  );
  const next = { ...row, suggestion };
  return next.salesFloorAcknowledgedPrice === effectivePrice(next)
    ? next
    : clearSalesFloorAcknowledgement(next);
}

export function setRowManualPrice(row: WorkbenchQueueRow, price: number | null): WorkbenchQueueRow {
  const manualPrice = price != null && price >= 1 ? Math.round(price) : null;
  const next = { ...row, manualPrice };
  return effectivePrice(next) === effectivePrice(row) ? next : clearSalesFloorAcknowledgement(next);
}

export function setRowQuantity(row: WorkbenchQueueRow, quantity: number): WorkbenchQueueRow {
  return applyRowQuantity({ ...row, quantityEdited: true }, quantity);
}

/** Crossing the safe count clears any previous acknowledgement, so protection has
 *  to be re-confirmed for the new amount. */
function applyRowQuantity(row: WorkbenchQueueRow, quantity: number): WorkbenchQueueRow {
  const next = Math.max(0, Math.min(row.verdict.total, Math.floor(quantity)));
  const keepAck = row.overrideAcknowledged && next <= row.quantity;
  return {
    ...row,
    quantity: next,
    overrideAcknowledged: next > row.verdict.safe ? keepAck : false,
    overrideAcknowledgedAt: next > row.verdict.safe && keepAck ? row.overrideAcknowledgedAt : null,
  };
}

export function reverifyRows(
  rows: readonly WorkbenchQueueRow[],
  context: SafetyContext,
): WorkbenchQueueRow[] {
  return rows.map((row) => {
    const verdict = safeToList(row.item, context);
    if (!row.quantityEdited) {
      return applyRowQuantity({ ...row, verdict }, defaultRowQuantity(verdict, row.existingOrder));
    }
    // Only tighter protection should trim a deliberate quantity override.
    const quantity =
      verdict.safe < row.verdict.safe ? Math.min(row.quantity, verdict.safe) : row.quantity;
    return applyRowQuantity({ ...row, verdict }, quantity);
  });
}

export function acknowledgeRowOverride(row: WorkbenchQueueRow, at: number): WorkbenchQueueRow {
  if (row.quantity <= row.verdict.safe) return row;
  return { ...row, overrideAcknowledged: true, overrideAcknowledgedAt: at };
}

export function rowNeedsOverride(row: WorkbenchQueueRow): boolean {
  return row.quantity > row.verdict.safe;
}

export function effectivePrice(row: WorkbenchQueueRow): number | null {
  if (row.manualPrice != null) return row.manualPrice;
  if (row.suggestion?.price != null) return row.suggestion.price;
  return row.existingOrder?.platinum ?? null;
}

export function rowBelowSalesFloor(
  row: WorkbenchQueueRow,
  floorPercent = DEFAULT_SALES_FLOOR_PERCENT,
): boolean {
  const price = row.suggestion?.price;
  const median = row.salesMedian48h;
  if (row.manualPrice != null || price == null || median == null) return false;
  if (!Number.isFinite(median) || median <= 0) return false;
  if (!Number.isFinite(floorPercent) || floorPercent <= 0) return false;
  const perTrade = normalizePerTrade(row.existingOrder?.perTrade ?? 1);
  return price / perTrade < (median * floorPercent) / 100;
}

export function rowHeldBySalesFloor(
  row: WorkbenchQueueRow,
  floorPercent = DEFAULT_SALES_FLOOR_PERCENT,
): boolean {
  return (
    rowBelowSalesFloor(row, floorPercent) && row.salesFloorAcknowledgedPrice !== effectivePrice(row)
  );
}

export function rowSalesFloorUnchecked(
  row: WorkbenchQueueRow,
  floorPercent: number,
  salesLoading: boolean,
): boolean {
  return (
    Number.isFinite(floorPercent) &&
    floorPercent > 0 &&
    row.manualPrice == null &&
    row.suggestion?.price != null &&
    row.salesMedian48h == null &&
    !salesLoading
  );
}

export function acknowledgeSalesFloor(
  row: WorkbenchQueueRow,
  floorPercent = DEFAULT_SALES_FLOOR_PERCENT,
): WorkbenchQueueRow {
  if (!rowBelowSalesFloor(row, floorPercent)) return row;
  return { ...row, salesFloorAcknowledgedPrice: effectivePrice(row) };
}

export function clearSalesFloorAcknowledgement(row: WorkbenchQueueRow): WorkbenchQueueRow {
  if (row.salesFloorAcknowledgedPrice == null) return row;
  return { ...row, salesFloorAcknowledgedPrice: null };
}

export type QueueListedFilter = "all" | "unlisted" | "listed";

interface QueueRowFilter {
  text?: string;
  plat?: PlatRange;
  listed?: QueueListedFilter;
}

function queueFilterPrice(row: WorkbenchQueueRow): number | null {
  return effectivePrice(row) ?? row.market?.lowestSell ?? null;
}

function matchesQueueText(row: WorkbenchQueueRow, text: string): boolean {
  const needle = text.trim().toLowerCase();
  return needle ? row.itemName.toLowerCase().includes(needle) : true;
}

function matchesQueueListed(row: WorkbenchQueueRow, listed: QueueListedFilter): boolean {
  if (listed === "all") return true;
  return listed === "listed" ? row.existingOrder != null : row.existingOrder == null;
}

/** A filter never touches `selected`, so a hidden ticked row still goes out with
 *  the plan. */
export function filterQueueRows(
  rows: readonly WorkbenchQueueRow[],
  filter: QueueRowFilter = {},
): WorkbenchQueueRow[] {
  const plat = filter.plat ?? NO_PLAT_RANGE;
  const listed = filter.listed ?? "all";
  const text = filter.text ?? "";
  return rows.filter(
    (row) =>
      matchesQueueText(row, text) &&
      matchesQueueListed(row, listed) &&
      withinPlatRange(queueFilterPrice(row), plat),
  );
}

export function unpricedHiddenCount(
  rows: readonly WorkbenchQueueRow[],
  filter: QueueRowFilter = {},
): number {
  if (!platRangeActive(filter.plat ?? NO_PLAT_RANGE)) return 0;
  return filterQueueRows(rows, { ...filter, plat: NO_PLAT_RANGE }).filter(
    (row) => queueFilterPrice(row) == null,
  ).length;
}

export function rowWarnings(
  row: WorkbenchQueueRow,
  salesFloorPercent = DEFAULT_SALES_FLOOR_PERCENT,
): WorkbenchQueueWarning[] {
  const warnings: WorkbenchQueueWarning[] = [];
  if (row.verdict.safe === 0 && !row.overrideAcknowledged) warnings.push("fully-protected");
  if (!row.sellBook) warnings.push("no-listing-data");
  else if ((row.market?.activeSellers ?? 0) < 3) warnings.push("low-liquidity");
  if (effectivePrice(row) == null) warnings.push("no-price");
  if (rowHeldBySalesFloor(row, salesFloorPercent)) warnings.push("below-sales");
  if (rowNeedsOverride(row) && !row.overrideAcknowledged) warnings.push("override-needed");
  return warnings;
}

export function bindingReasonKeys(verdict: SafetyVerdict): string[] {
  return verdict.reservations
    .filter((reservation: SafetyReservation) => reservation.binding)
    .map((reservation) => reservation.reasonKey);
}

/** The review lists these rows as skipped. They block only if nothing is listable. */
export function unpricedSelectedRows(rows: readonly WorkbenchQueueRow[]): WorkbenchQueueRow[] {
  return rows.filter((row) => row.selected && row.quantity > 0 && effectivePrice(row) == null);
}

export function heldSelectedRows(
  rows: readonly WorkbenchQueueRow[],
  salesFloorPercent = DEFAULT_SALES_FLOOR_PERCENT,
): WorkbenchQueueRow[] {
  return rows.filter(
    (row) => row.selected && row.quantity > 0 && rowHeldBySalesFloor(row, salesFloorPercent),
  );
}

export function overrideNeededCount(rows: readonly WorkbenchQueueRow[]): number {
  return rows.filter(
    (row) => row.selected && row.quantity > 0 && rowNeedsOverride(row) && !row.overrideAcknowledged,
  ).length;
}

export function rowListedUnchanged(row: WorkbenchQueueRow, ordersReady: boolean): boolean {
  return (
    ordersReady &&
    row.existingOrder != null &&
    row.existingOrder.quantity === row.quantity &&
    row.existingOrder.platinum === effectivePrice(row)
  );
}

interface SkippedListing {
  rowId: string;
  itemName: string;
  reason: "no-price" | "held" | "protected" | "unchanged";
}

function planBatch(
  rows: readonly WorkbenchQueueRow[],
  salesFloorPercent: number,
  ordersReady: boolean,
  skipped?: SkippedListing[],
) {
  const batch: WorkbenchQueueRow[] = [];
  let eligibleCount = 0;
  let unchangedRows = 0;
  for (const row of rows) {
    if (!row.selected || !(row.quantity > 0)) continue;
    let reason: SkippedListing["reason"] | undefined;
    if (effectivePrice(row) == null) reason = "no-price";
    else if (rowHeldBySalesFloor(row, salesFloorPercent)) reason = "held";
    else if (rowNeedsOverride(row) && !row.overrideAcknowledged) reason = "protected";
    else if (rowListedUnchanged(row, ordersReady)) reason = "unchanged";
    if (reason) {
      if (reason === "unchanged") unchangedRows++;
      skipped?.push({ rowId: row.rowId, itemName: row.itemName, reason });
      continue;
    }
    eligibleCount++;
    if (batch.length < WORKBENCH_MAX_ROWS_PER_RUN) batch.push(row);
  }
  return { batch, eligibleCount, unchangedRows };
}

interface WorkbenchPlanBuild {
  plan: WorkbenchPlan;
  skipped: SkippedListing[];
  eligibleCount: number;
  remaining: number;
}

/** The journal keys preexisting order ids and intents by planId, so two plans
 *  built in the same millisecond must not collide on the timestamp alone. */
let planSequence = 0;

export function buildPlanFromRows(
  rows: readonly WorkbenchQueueRow[],
  now: number,
  myOrders: readonly WfmOrder[] = [],
  salesFloorPercent = DEFAULT_SALES_FLOOR_PERCENT,
  ordersReady = false,
): WorkbenchPlanBuild {
  const skipped: SkippedListing[] = [];
  const { batch, eligibleCount } = planBatch(rows, salesFloorPercent, ordersReady, skipped);
  const planRows: WorkbenchPlanRow[] = batch.map((row) => {
    const price = effectivePrice(row) as number;
    const planRow: WorkbenchPlanRow = {
      rowId: row.rowId,
      mode: row.existingOrder ? "update" : "create",
      slug: row.slug,
      itemName: row.itemName,
      quantity: row.quantity,
      platinum: price,
    };
    if (row.rank != null) planRow.rank = row.rank;
    if (row.subtype) planRow.subtype = row.subtype;
    if (row.existingOrder) planRow.orderId = row.existingOrder.id;
    if (rowNeedsOverride(row) && row.overrideAcknowledged) {
      planRow.override = {
        acknowledgedAt: row.overrideAcknowledgedAt ?? now,
        reasonKeys: bindingReasonKeys(row.verdict),
      };
    }
    return planRow;
  });
  const plan: WorkbenchPlan = {
    planId: `plan-${now}-${++planSequence}`,
    createdAt: now,
    rows: planRows,
  };
  // Recorded before anything is sent, so review can tell a created order from
  // one that was already on the account.
  const knownOrderIds = myOrders.map((order) => order.id).filter((id) => Boolean(id));
  if (knownOrderIds.length > 0) plan.knownOrderIds = knownOrderIds;
  return { plan, skipped, eligibleCount, remaining: eligibleCount - planRows.length };
}

type ListingReviewLine = Pick<
  WorkbenchPlanRow,
  "rowId" | "itemName" | "mode" | "quantity" | "platinum"
> & {
  previousQuantity?: number;
  previousPlatinum?: number;
};

export interface ListingReview {
  readonly plan: WorkbenchPlan;
  readonly lines: readonly Readonly<ListingReviewLine>[];
  readonly totals: Readonly<Pick<WorkbenchTotals, "newRows" | "updateRows" | "units" | "platinum">>;
  readonly skipped: readonly Readonly<SkippedListing>[];
  readonly remaining: number;
}

function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object") deepFreeze(child);
  }
  return Object.freeze(value);
}

export function buildListingReview(
  rows: readonly WorkbenchQueueRow[],
  now: number,
  myOrders: readonly WfmOrder[] = [],
  salesFloorPercent = DEFAULT_SALES_FLOOR_PERCENT,
  ordersReady = false,
): ListingReview {
  const { plan, skipped, remaining } = buildPlanFromRows(
    rows,
    now,
    myOrders,
    salesFloorPercent,
    ordersReady,
  );
  const orders = new Map(rows.map((row) => [row.rowId, row.existingOrder]));
  const totals = { newRows: 0, updateRows: 0, units: 0, platinum: 0 };
  const lines = plan.rows.map(({ rowId, itemName, mode, quantity, platinum }) => {
    const line: ListingReviewLine = { rowId, itemName, mode, quantity, platinum };
    totals.units += quantity;
    totals.platinum += quantity * platinum;
    if (mode === "update") {
      totals.updateRows++;
      const previous = orders.get(rowId);
      if (previous) {
        line.previousQuantity = previous.quantity;
        line.previousPlatinum = previous.platinum;
      }
    } else {
      totals.newRows++;
    }
    return line;
  });
  return deepFreeze({ plan, lines, totals, skipped, remaining });
}

export function listingReviewSendArgs(
  review: ListingReview,
  rows: readonly WorkbenchQueueRow[],
  safetyContext: SafetyContext,
  now: number,
) {
  const { plan } = review;
  const ids = new Set(plan.rows.map((row) => row.rowId));
  const snapshot = captureSafetySnapshot(
    rows.filter((row) => ids.has(row.rowId)),
    safetyContext,
    now,
  );
  return { plan, snapshot };
}

/** Fresh snapshot at confirm time: verdicts are recomputed from the live
 *  safety context, never copied from what the queue was built with. */
export function captureSafetySnapshot(
  rows: readonly WorkbenchQueueRow[],
  context: SafetyContext,
  now: number,
): WorkbenchSafetySnapshot {
  const snapshot: WorkbenchSafetySnapshot = { capturedAt: now, rows: {} };
  for (const row of rows) {
    const verdict = safeToList(row.item, context);
    snapshot.rows[row.rowId] = { safe: verdict.safe, total: verdict.total };
  }
  return snapshot;
}

export function rowSafetyKey(row: WorkbenchQueueRow): string {
  return safetyKeyFor(row.item);
}

/** rows and unchangedRows cover the selection. All other totals cover the first batch. */
interface WorkbenchTotals {
  rows: number;
  unchangedRows: number;
  batchRows: number;
  newRows: number;
  updateRows: number;
  units: number;
  platinum: number;
}

export function planTotals(
  rows: readonly WorkbenchQueueRow[],
  salesFloorPercent = DEFAULT_SALES_FLOOR_PERCENT,
  ordersReady = false,
): WorkbenchTotals {
  const { batch, eligibleCount, unchangedRows } = planBatch(rows, salesFloorPercent, ordersReady);
  const updateRows = batch.filter((row) => row.existingOrder != null).length;
  return {
    rows: eligibleCount,
    unchangedRows,
    batchRows: batch.length,
    newRows: batch.length - updateRows,
    updateRows,
    units: batch.reduce((sum, row) => sum + row.quantity, 0),
    platinum: batch.reduce((sum, row) => sum + row.quantity * (effectivePrice(row) ?? 0), 0),
  };
}

interface ListBlockedInput {
  reviewRequired: boolean;
  running: boolean;
  loggedIn: boolean;
  ordersBusy: boolean;
  ordersReady: boolean;
  marketBusy: boolean;
  marketDone: number;
  marketTotal: number;
  pricingInputsInvalid: boolean;
  pricingPending: boolean;
  unpricedCount: number;
  eligibleCount: number;
  selectedCount: number;
  heldCount: number;
  overrideNeededCount: number;
  unchangedCount: number;
}

type ListBlockedReason =
  | { kind: "review-required" }
  | { kind: "running" }
  | { kind: "signed-out" }
  | { kind: "reading-orders" }
  | { kind: "orders-unreadable" }
  | { kind: "pricing-inputs" }
  | { kind: "pricing"; done?: number; total?: number }
  | { kind: "unpriced"; count: number }
  | {
      kind: "nothing-to-list";
      selectedCount: number;
      heldCount: number;
      overrideNeededCount: number;
      unchangedCount: number;
    };

export function resolveListBlockedReason(input: ListBlockedInput): ListBlockedReason | null {
  if (input.reviewRequired) return { kind: "review-required" };
  if (input.running) return { kind: "running" };
  if (!input.loggedIn) return { kind: "signed-out" };
  if (input.ordersBusy) return { kind: "reading-orders" };
  if (!input.ordersReady) return { kind: "orders-unreadable" };
  if (input.marketBusy)
    return { kind: "pricing", done: input.marketDone, total: input.marketTotal };
  if (input.pricingInputsInvalid) return { kind: "pricing-inputs" };
  if (input.pricingPending) return { kind: "pricing" };
  if (input.eligibleCount > 0) return null;
  if (input.unpricedCount > 0) return { kind: "unpriced", count: input.unpricedCount };
  return {
    kind: "nothing-to-list",
    selectedCount: input.selectedCount,
    heldCount: input.heldCount,
    overrideNeededCount: input.overrideNeededCount,
    unchangedCount: input.unchangedCount,
  };
}
