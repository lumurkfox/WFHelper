import { withScope } from "./logger";
import * as wfmOrders from "./wfmOrders";
import type { NormalisedOrder } from "./wfmOrders";
import * as wfmSession from "./wfmSession";
import * as wfmCatalog from "./wfmCatalog";
import * as wfmContracts from "./wfmContracts";
import { lookupTradedCatalogItem } from "./tradeItemName";
import {
  isVeiledRivenName,
  parseTradedItemName,
  veiledRivenMarketName,
} from "../config/shared/tradeItemName";
import { normalizeForSearch, normalizeForSlug } from "../config/shared/textNormalize";
import { normalizeSubtype } from "../config/shared/wfmOrders";
import type { TradeType, TradeDirection } from "../config/shared/statsTypes";
import type { TradeMatchPayload } from "../config/shared/tradeMatch";

const log = withScope("tradeWfmMatcher");

interface ParsedTradeForMatching {
  partner: string;
  platChange: number;
  type: TradeType;
  items: Array<{ displayName: string; count: number; direction: TradeDirection }>;
}

type WfmTradeMatch = TradeMatchPayload;

const _recentlyClosedOrders = new Map<string, number>();
const CLOSE_DEDUP_MS = 30_000;
const CONTRACT_PAGE_LIMIT = 100;

function normalizeName(name: string): string {
  return normalizeForSearch(name.replace(/ Blueprint$/i, ""));
}

interface PreparedTradeItem {
  item: ParsedTradeForMatching["items"][number];
  parsed: ReturnType<typeof parseTradedItemName>;
  slug: string | null;
  remaining: number;
}

function perTradeOf(order: NormalisedOrder): number {
  return Math.max(1, order.perTrade ?? 1);
}

function closeableQuantity(order: NormalisedOrder, tradedQuantity: number): number {
  const available = Math.min(tradedQuantity, order.quantity || 1);
  return available % perTradeOf(order) === 0 ? available : 0;
}

// A localized client can store "Visi-crítacan"; the dialog spells it without the
// accent, and the slug fold would turn the accented letter into a separator.
function rivenSuffixKey(suffix: string): string | null {
  return normalizeForSlug(suffix.normalize("NFD").replace(/\p{M}/gu, ""));
}

async function matchesTradeRank(order: NormalisedOrder, rank: number): Promise<boolean> {
  if (order.modRank === rank) return true;
  if (rank !== 0 || order.modRank !== null || !order.itemId || !order.itemUrlName) return false;

  try {
    // Rankless mods still log RANK 0.
    const details = await wfmCatalog.lookupItemDetails(order.itemUrlName);
    return (
      details?.id === order.itemId &&
      details.url_name === order.itemUrlName &&
      details.hasRanks === false
    );
  } catch (err) {
    log.warn("[Matcher] Could not verify the item's rank policy:", String(err));
    return false;
  }
}

function cleanupRecentlyClosed(): void {
  const now = Date.now();
  for (const [id, ts] of _recentlyClosedOrders) {
    if (now - ts > CLOSE_DEDUP_MS) _recentlyClosedOrders.delete(id);
  }
}

export async function matchTradeToOrders(trade: ParsedTradeForMatching): Promise<WfmTradeMatch[]> {
  return (await matchTradeToOrdersWithCoverage(trade)).matches;
}

/** The matches, and whether they cover every traded item (for the price check). */
export async function matchTradeToOrdersWithCoverage(
  trade: ParsedTradeForMatching,
): Promise<{ matches: WfmTradeMatch[]; complete: boolean }> {
  const partial = (matches: WfmTradeMatch[]) => ({ matches, complete: false });
  if (!wfmSession.getToken()) {
    log.info("[Matcher] Skipping - not logged in to WFM");
    return partial([]);
  }

  const relevantItems = trade.items.filter((i) =>
    trade.type === "sale" ? i.direction === "given" : i.direction === "received",
  );

  if (relevantItems.length === 0) {
    log.info("[Matcher] No relevant items to match");
    return partial([]);
  }

  cleanupRecentlyClosed();

  const matches: WfmTradeMatch[] = [];
  const usedOrderIds = new Set<string>();
  const preparedItems: PreparedTradeItem[] = relevantItems.map((item) => {
    const parsed = parseTradedItemName(item.displayName);
    const catalogItem = lookupTradedCatalogItem(item.displayName);
    return {
      item,
      parsed,
      slug: catalogItem?.url_name ?? null,
      remaining: item.count,
    };
  });

  const rivenResult = await matchRivenContracts(preparedItems, trade);
  matches.push(...rivenResult.matches);
  // An auction that cannot be told from another of a different price has no price to judge.
  const covered = () => ({
    matches,
    complete: !rivenResult.unpriced && preparedItems.every((item) => item.remaining < 1),
  });
  // Auctions may already cover every item; the sell orders are then not needed.
  if (preparedItems.every((item) => item.remaining < 1)) return covered();

  let orders: { sell: NormalisedOrder[]; buy: NormalisedOrder[] };
  try {
    orders = await wfmOrders.getMyOrders();
  } catch (err) {
    log.warn("[Matcher] Failed to fetch orders:", String(err));
    return covered();
  }

  const candidateOrders = trade.type === "sale" ? orders.sell : orders.buy;
  if (candidateOrders.length === 0) {
    log.info(`[Matcher] No ${trade.type === "sale" ? "sell" : "buy"} orders to match against`);
    return covered();
  }

  const tradedCounts = new Map<string, number>();
  for (const item of preparedItems) {
    if (!item.slug || item.remaining < 1) continue;
    tradedCounts.set(item.slug, (tradedCounts.get(item.slug) || 0) + item.remaining);
  }
  const setResult = await matchSetOrders(candidateOrders, tradedCounts, trade);
  matches.push(...setResult.matches);
  for (const match of setResult.matches) usedOrderIds.add(match.orderId);
  for (const [slug, consumed] of setResult.consumedCounts) {
    let remainingToConsume = consumed;
    for (const item of preparedItems) {
      if (item.slug !== slug || remainingToConsume < 1) continue;
      const used = Math.min(item.remaining, remainingToConsume);
      item.remaining -= used;
      remainingToConsume -= used;
    }
  }

  for (const prepared of preparedItems) {
    if (prepared.remaining < 1) continue;
    if (prepared.slug && setResult.blockedSlugs.has(prepared.slug)) continue;

    const normalizedItem = normalizeName(prepared.parsed.baseName);
    if (!normalizedItem) continue;
    // The dialog says "Rifle Riven Mod (RIVEN RANK 0)"; the market item is "Rifle Riven Mod (Veiled)".
    const veiled = isVeiledRivenName(prepared.parsed.baseName);
    const veiledName = veiled
      ? normalizeName(veiledRivenMarketName(prepared.parsed.baseName))
      : null;

    let matching = candidateOrders.filter((order: NormalisedOrder) => {
      if (_recentlyClosedOrders.has(order.id) || usedOrderIds.has(order.id)) return false;

      const orderItemName = normalizeName(String(order.itemName || ""));
      if (orderItemName === normalizedItem || orderItemName === veiledName) return true;
      if (prepared.slug && order.itemUrlName === prepared.slug) return true;

      return false;
    });

    // A veiled riven is always rank 0 and its listing carries no rank.
    if (prepared.parsed.rank != null && !veiled) {
      const rank = prepared.parsed.rank;
      const rankMatches = await Promise.all(matching.map((order) => matchesTradeRank(order, rank)));
      matching = matching.filter((_, index) => rankMatches[index]);
    }
    if (matching.length === 0) continue;
    // The trade log does not say whether the riven was revealed, so listings of
    // both kinds are indistinguishable: better no match than the wrong one.
    if (veiled && new Set(matching.map((order) => normalizeSubtype(order.subtype))).size > 1) {
      log.info(`[Matcher] "${prepared.parsed.baseName}" is listed both unrevealed and revealed`);
      continue;
    }

    matching.sort((a: NormalisedOrder, b: NormalisedOrder) => {
      if (relevantItems.length === 1) {
        const platDiffA = Math.abs((a.platinum || 0) - trade.platChange);
        const platDiffB = Math.abs((b.platinum || 0) - trade.platChange);
        if (platDiffA !== platDiffB) return platDiffA - platDiffB;
      }
      return (a.quantity || 1) - (b.quantity || 1);
    });

    const bestMatch = matching[0];
    const closeQty = closeableQuantity(bestMatch, prepared.remaining);
    if (closeQty < 1) {
      log.warn(`[Matcher] Order ${bestMatch.id} cannot close ${prepared.remaining} unit(s)`);
      continue;
    }

    usedOrderIds.add(bestMatch.id);
    prepared.remaining -= closeQty;
    matches.push({
      kind: "order",
      orderId: bestMatch.id,
      itemName: bestMatch.itemName || prepared.item.displayName,
      itemUrlName: bestMatch.itemUrlName || prepared.slug,
      itemThumb: bestMatch.itemThumb || null,
      quantity: closeQty,
      platinum: bestMatch.platinum || 0,
      perTrade: perTradeOf(bestMatch),
      partner: trade.partner,
      type: trade.type,
    });
  }

  if (matches.length === 0) {
    const tradedSummary = relevantItems
      .map((item) => `"${item.displayName}" x${item.count}`)
      .join(", ");
    log.info(
      `[Matcher] No matching WFM orders found for traded items: ${tradedSummary} ` +
        `(${candidateOrders.length} ${trade.type === "sale" ? "sell" : "buy"} order(s) checked)`,
    );
  }
  return covered();
}

async function matchRivenContracts(
  items: PreparedTradeItem[],
  trade: ParsedTradeForMatching,
): Promise<{ matches: WfmTradeMatch[]; unpriced: boolean }> {
  const none = { matches: [], unpriced: false };
  if (trade.type !== "sale") return none;
  const rivenItems = items.filter((item) => item.parsed.riven);
  if (rivenItems.length === 0) return none;

  let contracts: Awaited<ReturnType<typeof wfmContracts.getMyContracts>>["contracts"];
  try {
    contracts = (await wfmContracts.getMyContracts({ limit: CONTRACT_PAGE_LIMIT })).contracts;
  } catch (err) {
    log.warn("[Matcher] Failed to fetch riven auctions:", String(err));
    return none;
  }

  const matches: WfmTradeMatch[] = [];
  const usedAuctionIds = new Set<string>();
  let unpriced = false;
  for (const item of rivenItems) {
    const { baseName, riven } = item.parsed;
    if (!riven) continue;

    const weaponSlug = normalizeForSlug(riven.weapon);
    const sameWeapon = contracts.filter(
      (contract) =>
        !_recentlyClosedOrders.has(contract.id) &&
        !usedAuctionIds.has(contract.id) &&
        contract.weaponUrlName &&
        normalizeForSlug(contract.weaponUrlName) === weaponSlug,
    );
    const suffixSlug = rivenSuffixKey(riven.suffix);
    const exact = sameWeapon.filter(
      (contract) => contract.rivenSuffix && rivenSuffixKey(contract.rivenSuffix) === suffixSlug,
    );
    // A sole auction of the weapon stands in only when its roll is unknown: a
    // known roll that differs is another riven.
    const [sole] = sameWeapon;
    const soleFits =
      sameWeapon.length === 1 && (!suffixSlug || !rivenSuffixKey(sole.rivenSuffix ?? ""));
    const best = exact[0] || (soleFits ? sole : null);
    if (!best) {
      log.info(
        `[Matcher] No riven auction matched "${baseName}" (${sameWeapon.length} for weapon)`,
      );
      continue;
    }

    // Same-named rivens at different prices cannot be told apart from the log.
    const ambiguous = exact.some((contract) => contract.platinum !== best.platinum);
    if (ambiguous) {
      unpriced = true;
      log.info(`[Matcher] Several "${baseName}" auctions ask different prices; not pricing it`);
    }
    usedAuctionIds.add(best.id);
    item.remaining = Math.max(0, item.remaining - 1);
    matches.push({
      kind: "contract",
      orderId: best.id,
      itemName: baseName,
      itemUrlName: best.weaponUrlName,
      itemThumb: best.itemThumb,
      quantity: 1,
      platinum: rivenItems.length === 1 ? trade.platChange || best.platinum : best.platinum,
      ...(ambiguous ? {} : { askPlatinum: best.platinum }),
      partner: trade.partner,
      type: trade.type,
    });
  }
  return { matches, unpriced };
}

interface SetMatchResult {
  matches: WfmTradeMatch[];
  consumedCounts: ReadonlyMap<string, number>;
  blockedSlugs: ReadonlySet<string>;
}

async function matchSetOrders(
  candidateOrders: NormalisedOrder[],
  tradedCounts: Map<string, number>,
  trade: ParsedTradeForMatching,
): Promise<SetMatchResult> {
  const noMatch: SetMatchResult = {
    matches: [],
    consumedCounts: new Map(),
    blockedSlugs: new Set(),
  };
  if (tradedCounts.size < 2) return noMatch;

  const setOrders = new Map<string, NormalisedOrder[]>();
  for (const order of candidateOrders) {
    if (_recentlyClosedOrders.has(order.id)) continue;
    const slug = order.itemUrlName || "";
    if (!slug.endsWith("_set")) continue;
    const matchingOrders = setOrders.get(slug);
    if (matchingOrders) matchingOrders.push(order);
    else setOrders.set(slug, [order]);
  }
  if (setOrders.size === 0) return noMatch;

  const blockedSlugs = new Set<string>();
  const definitions = new Map<
    string,
    { kind: "set"; setSlug: string; parts: Array<{ slug: string; quantityInSet: number }> }
  >();
  for (const slug of tradedCounts.keys()) {
    const result = await wfmCatalog.resolveSetMembership(slug);
    if (result.kind === "unavailable") {
      blockedSlugs.add(slug);
    } else if (result.kind === "set") {
      for (const part of result.parts) blockedSlugs.delete(part.slug);
      if (setOrders.has(result.setSlug)) definitions.set(result.setSlug, result);
    }
  }

  const availableCounts = new Map(tradedCounts);
  const consumedCounts = new Map<string, number>();
  const matches: WfmTradeMatch[] = [];
  for (const definition of definitions.values()) {
    let setsCovered = Infinity;
    for (const part of definition.parts) {
      const have = availableCounts.get(part.slug) || 0;
      setsCovered = Math.min(setsCovered, Math.floor(have / part.quantityInSet));
    }
    if (!Number.isFinite(setsCovered) || setsCovered < 1) continue;

    const orders = setOrders.get(definition.setSlug) || [];
    const best = orders.sort((a, b) => (a.quantity || 1) - (b.quantity || 1))[0];
    if (!best) continue;

    const closeQty = closeableQuantity(best, setsCovered);
    if (closeQty < 1) {
      for (const part of definition.parts) blockedSlugs.add(part.slug);
      continue;
    }
    // Parts count as consumed only for the sets the listing really closes.
    for (const part of definition.parts) {
      const consumed = closeQty * part.quantityInSet;
      availableCounts.set(part.slug, (availableCounts.get(part.slug) || 0) - consumed);
      consumedCounts.set(part.slug, (consumedCounts.get(part.slug) || 0) + consumed);
    }
    matches.push({
      kind: "order",
      orderId: best.id,
      itemName: best.itemName || "(set)",
      itemUrlName: best.itemUrlName || null,
      itemThumb: best.itemThumb || null,
      quantity: closeQty,
      platinum: best.platinum || 0,
      perTrade: perTradeOf(best),
      partner: trade.partner,
      type: trade.type,
    });
  }

  return { matches, consumedCounts, blockedSlugs };
}

/** Closes a match once despite duplicate EE.log delivery. */
export async function closeMatchedOrder(match: WfmTradeMatch): Promise<boolean> {
  try {
    log.info(`[Matcher] Closing ${match.kind} ${match.orderId} (${match.itemName})`);
    if (match.kind === "contract") await wfmContracts.closeContract(match.orderId);
    else await wfmOrders.closeOrder(match.orderId, match.quantity);
    _recentlyClosedOrders.set(match.orderId, Date.now());
    log.info(`[Matcher] ${match.kind} ${match.orderId} closed successfully`);
    return true;
  } catch (err) {
    log.warn(`[Matcher] Failed to close order ${match.orderId}:`, String(err));
    return false;
  }
}
