import { describe, expect, it, vi } from "vitest";

import { buildSafetyContext, safeToList } from "../../../../src/lib/inventory/safetyRules.js";
import { createApplyGeneration } from "../../../../src/lib/tradeWorkbench/liveApply.js";
import { createMedianLoader } from "../../../../src/lib/tradeWorkbench/medianReference.js";
import {
  acknowledgeRowOverride,
  acknowledgeSalesFloor,
  applyStrategy,
  attachExistingOrders,
  attachMarketData,
  bindingReasonKeys,
  buildListingReview,
  buildPlanFromRows,
  buildQueueRows,
  buildSelectedQueueRows,
  buildSelectionSafetyContext,
  captureSafetySnapshot,
  clearSalesFloorAcknowledgement,
  DEFAULT_SALES_FLOOR_PERCENT,
  dropStaleMarketData,
  mergeQueueRows,
  effectivePrice,
  eligibleSelectionKeys,
  filterQueueRows,
  heldSelectedRows,
  listingReviewSendArgs,
  loadQueueMarketData,
  loadSalesReferencesForApply,
  overrideNeededCount,
  planTotals,
  pricingLoadsPending,
  relicSubtypeFor,
  resolveListBlockedReason,
  resolveQueueSlug,
  reverifyRows,
  rowBelowSalesFloor,
  rowHeldBySalesFloor,
  rowListedUnchanged,
  rowNeedsOverride,
  rowSafetyKey,
  rowSalesFloorUnchecked,
  rowWarnings,
  rowsMissingSalesReference,
  rowsNeedingMarketData,
  rowsNeedingSalesMedianReload,
  salesMedianWriteIds,
  selectionKeyFor,
  setRowManualPrice,
  setRowQuantity,
  unpricedHiddenCount,
  unpricedSelectedRows,
  type WorkbenchQueueRow,
} from "../../../../src/lib/tradeWorkbench/queueModel.js";
import { NO_PLAT_RANGE } from "../../../../src/lib/market/platRange.js";
import {
  parseWorkbenchPlan,
  WORKBENCH_MAX_ROWS_PER_RUN,
} from "../../../../config/shared/tradeWorkbenchTypes.js";
import type { PricingListing } from "../../../../src/lib/tradeWorkbench/pricingStrategies.js";
import type { ItemDbEntry, ParsedItem } from "../../../../src/types/inventory.js";
import type { WfmItemsLookup } from "../../../../src/types/ipc.js";
import type { WfmOrder } from "../../../../src/types/market.js";

function makeItem(name: string, overrides: Partial<ParsedItem> = {}): ParsedItem {
  return {
    name,
    internalName: `/Lotus/Test/${name.replace(/\s+/g, "")}`,
    category: "Misc",
    categoryLabel: "Misc",
    rank: 0,
    maxRank: 0,
    imageUrl: null,
    isPrime: false,
    masteryReq: 0,
    vaulted: false,
    tradable: true,
    description: "",
    components: [],
    drops: [],
    wikiaUrl: null,
    amount: 5,
    inventoryGroup: "all_parts",
    ...overrides,
  };
}

function lookupFor(...items: Array<{ name: string; slug: string }>): WfmItemsLookup {
  const lookup: WfmItemsLookup = {};
  for (const item of items) {
    lookup[item.name.toLowerCase()] = { url_name: item.slug, item_name: item.name };
  }
  return lookup;
}

function makeOrder(overrides: Partial<WfmOrder> = {}): WfmOrder {
  return {
    id: "order-1",
    orderType: "sell",
    platinum: 30,
    quantity: 2,
    visible: true,
    modRank: null,
    itemId: "abc",
    itemName: "Lex Prime Barrel",
    itemUrlName: "lex_prime_barrel",
    itemThumb: null,
    ...overrides,
  };
}

const EMPTY_CTX = buildSafetyContext({ itemDb: {} });

function sellBook(...prices: number[]): PricingListing[] {
  return prices.map((platinum, index) => ({
    platinum,
    quantity: 1,
    status: "ingame",
    userName: `seller${index}`,
  }));
}

function pricedRows(count: number): WorkbenchQueueRow[] {
  const rows: WorkbenchQueueRow[] = [];
  for (let i = 0; i < count; i++) {
    const built = buildQueueRows(
      [makeItem(`Item ${i}`)],
      EMPTY_CTX,
      lookupFor({ name: `Item ${i}`, slug: `item_${i}` }),
    );
    rows.push({ ...built[0], rowId: `r${i}`, selected: true, manualPrice: 5 });
  }
  return rows;
}

it("reports the highest-priority listing blocker until all blockers clear", () => {
  const input = {
    reviewRequired: true,
    running: true,
    loggedIn: false,
    ordersBusy: true,
    ordersReady: false,
    marketBusy: true,
    marketDone: 12,
    marketTotal: 20,
    pricingInputsInvalid: true,
    pricingPending: true,
    unpricedCount: 3,
    eligibleCount: 0,
    selectedCount: 7,
    heldCount: 2,
    overrideNeededCount: 1,
    unchangedCount: 4,
  };
  const reason = () => resolveListBlockedReason(input);
  expect(reason()).toEqual({ kind: "review-required" });
  input.reviewRequired = false;
  expect(reason()).toEqual({ kind: "running" });
  input.running = false;
  expect(reason()).toEqual({ kind: "signed-out" });
  input.loggedIn = true;
  expect(reason()).toEqual({ kind: "reading-orders" });
  input.ordersBusy = false;
  expect(reason()).toEqual({ kind: "orders-unreadable" });
  input.ordersReady = true;
  expect(reason()).toEqual({ kind: "pricing", done: 12, total: 20 });
  input.marketBusy = false;
  expect(reason()).toEqual({ kind: "pricing-inputs" });
  input.pricingInputsInvalid = false;
  expect(reason()).toEqual({ kind: "pricing" });
  input.pricingPending = false;
  expect(resolveListBlockedReason({ ...input, marketBusy: true })).toEqual({
    kind: "pricing",
    done: 12,
    total: 20,
  });
  expect(reason()).toEqual({ kind: "unpriced", count: 3 });
  expect(resolveListBlockedReason({ ...input, eligibleCount: 2 })).toBeNull();
  input.unpricedCount = 0;
  expect(reason()).toEqual({
    kind: "nothing-to-list",
    selectedCount: 7,
    heldCount: 2,
    overrideNeededCount: 1,
    unchangedCount: 4,
  });
  input.eligibleCount = 1;
  expect(reason()).toBeNull();
});

describe("listing review", () => {
  it("sends the frozen reviewed plan with fresh safety counts for only its rows", () => {
    const rows = pricedRows(3);
    rows[0].quantity = 2;
    rows[1].quantity = 3;
    rows[1].manualPrice = 8;
    rows[1].existingOrder = { id: "live", quantity: 1, platinum: 12, perTrade: 1 };
    rows[2].manualPrice = null;
    const review = buildListingReview(rows, 10, [makeOrder({ id: "live" })], 60, true);
    const expected = [
      { rowId: "r0", itemName: "Item 0", mode: "create", quantity: 2, platinum: 5 },
      { rowId: "r1", itemName: "Item 1", mode: "update", quantity: 3, platinum: 8 },
    ];
    rows[0].manualPrice = 99;
    rows[0].selected = false;
    rows[1].quantity = 4;
    rows[1].existingOrder.platinum = 50;
    rows[2].manualPrice = 7;
    expect(review.plan.rows).toMatchObject(expected);
    expect(review.plan.knownOrderIds).toEqual(["live"]);
    expect(review.lines).toEqual([
      expected[0],
      { ...expected[1], previousQuantity: 1, previousPlatinum: 12 },
    ]);
    expect(review.totals).toEqual({ newRows: 1, updateRows: 1, units: 5, platinum: 34 });
    expect(review.skipped).toEqual([{ rowId: "r2", itemName: "Item 2", reason: "no-price" }]);
    for (const value of [
      review,
      review.plan,
      review.plan.rows,
      ...review.plan.rows,
      review.plan.knownOrderIds,
      review.lines,
      ...review.lines,
      review.totals,
      review.skipped,
      ...review.skipped,
    ]) {
      expect(Object.isFrozen(value)).toBe(true);
    }

    const context = buildSafetyContext({
      itemDb: {},
      settings: { spareDefault: 0, spares: {}, locks: [rows[0].item.internalName], setKeep: [] },
    });
    const current = rows.map((row) => ({ ...row, item: { ...row.item, amount: 4 } }));
    const { plan, snapshot } = listingReviewSendArgs(review, current, context, 42);
    expect(plan).toBe(review.plan);
    expect(snapshot).toEqual({
      capturedAt: 42,
      rows: { r0: { safe: 0, total: 4 }, r1: { safe: 4, total: 4 } },
    });
  });

  it("keeps eligible overflow separate from skipped rows even past the cap", () => {
    const rows = pricedRows(WORKBENCH_MAX_ROWS_PER_RUN + 3);
    const last = rows[rows.length - 1];
    last.manualPrice = null;
    const review = buildListingReview(rows, 1);
    expect(review.lines).toHaveLength(WORKBENCH_MAX_ROWS_PER_RUN);
    expect(review.totals.newRows).toBe(WORKBENCH_MAX_ROWS_PER_RUN);
    expect(review.remaining).toBe(2);
    expect(review.skipped).toEqual([
      { rowId: last.rowId, itemName: last.itemName, reason: "no-price" },
    ]);
  });
});

describe("workbench queue selection", () => {
  it("builds rows only for catalog-resolvable items and defaults qty to safe", () => {
    const items = [makeItem("Lex Prime Barrel"), makeItem("Unknown Thing")];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].slug).toBe("lex_prime_barrel");
    expect(rows[0].verdict.safe).toBe(5);
    expect(rows[0].quantity).toBe(5);
  });

  it("skips WFM-excluded slugs and incomplete sets", () => {
    const items = [
      makeItem("Vendor Relic"),
      makeItem("Partial Set", { inventoryGroup: "incomplete_sets" }),
    ];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor(
        { name: "Vendor Relic", slug: "vendor_relic" },
        { name: "Partial Set", slug: "partial_set" },
      ),
    );
    expect(rows).toHaveLength(0);
  });

  it("respects safety caps: protected copies need an explicit override", () => {
    const items = [makeItem("Boltor", { inventoryGroup: "equipment", amount: 2 })];
    const rows = buildQueueRows(items, EMPTY_CTX, lookupFor({ name: "Boltor", slug: "boltor" }));
    expect(rows[0].verdict).toMatchObject({ total: 2, reserved: 1, safe: 1 });
    expect(rows[0].quantity).toBe(1);
    expect(rowSafetyKey(rows[0])).toBe(rows[0].item.internalName);
    expect(bindingReasonKeys(rows[0].verdict)).toEqual(["inventory.safety.reason.lastCopy"]);

    let row = setRowQuantity(rows[0], 2);
    expect(rowNeedsOverride(row)).toBe(true);
    expect(rowWarnings(row)).toContain("override-needed");

    row = acknowledgeRowOverride(row, 123);
    expect(row.overrideAcknowledged).toBe(true);
    expect(row.overrideAcknowledgedAt).toBe(123);

    expect(setRowQuantity(row, 99).quantity).toBe(2);

    const sold = setRowQuantity(
      { ...row, verdict: { ...row.verdict, total: 1, safe: 1, reserved: 0 } },
      row.quantity,
    );
    expect(sold.quantity).toBe(1);
    expect(sold.overrideAcknowledged).toBe(false);
  });

  it("raising the quantity past a prior acknowledgement re-requires consent", () => {
    const spareCtx = buildSafetyContext({
      itemDb: {},
      settings: { spareDefault: 2, spares: {}, locks: [], setKeep: [] },
    });
    const items = [makeItem("Ammo Drum", { amount: 5 })];
    const rows = buildQueueRows(
      items,
      spareCtx,
      lookupFor({ name: "Ammo Drum", slug: "ammo_drum" }),
    );
    expect(rows[0].verdict).toMatchObject({ total: 5, safe: 3 });

    let row = acknowledgeRowOverride(setRowQuantity(rows[0], 4), 1);
    expect(row.overrideAcknowledged).toBe(true);
    row = setRowQuantity(row, 5);
    expect(row.overrideAcknowledged).toBe(false);
    row = setRowQuantity(acknowledgeRowOverride(row, 2), 3);
    expect(row.overrideAcknowledged).toBe(false);
    expect(rowNeedsOverride(row)).toBe(false);
  });

  it("defaults to a price-only update when more copies are safe", () => {
    const items = [makeItem("Lex Prime Barrel", { amount: 4 })];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    let row = attachMarketData(rows[0], sellBook(28, 28, 29, 31), null, [makeOrder()]);
    expect(row).toMatchObject({ verdict: { safe: 4 }, quantity: 2, quantityEdited: false });
    expect(rowListedUnchanged(row, true)).toBe(true);
    expect(row.existingOrder).toEqual({ id: "order-1", platinum: 30, quantity: 2, perTrade: 1 });
    expect(row.market?.lowestSell).toBe(28);
    expect(row.market?.activeSellers).toBe(4);

    row = applyStrategy(row, { id: "match-cheapest" }, null);
    expect(row.suggestion?.price).toBe(28);
    row = { ...row, selected: true };

    const { plan, lines } = buildListingReview([row], 1000, [makeOrder()], 60, true);
    expect(lines[0]).toMatchObject({ previousQuantity: 2, quantity: 2 });
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({
      mode: "update",
      orderId: "order-1",
      platinum: 28,
      quantity: 2,
      slug: "lex_prime_barrel",
    });
  });

  it("keeps a player raise across order and book refreshes and caps edits at total", () => {
    const item = makeItem("Lex Prime Barrel", { amount: 4 });
    const lookup = lookupFor({ name: item.name, slug: "lex_prime_barrel" });
    const rows = buildSelectedQueueRows([item], EMPTY_CTX, lookup, new Set([item.internalName]));
    const orders = [makeOrder()];
    const [listed] = attachExistingOrders(rows, orders);
    const edited = setRowQuantity(listed, 3);
    const [refreshed] = attachExistingOrders([edited], orders);
    expect(refreshed.quantity).toBe(3);
    const priced = attachMarketData(refreshed, sellBook(30), null, orders);
    const review = buildListingReview([priced], 1, orders, 60, true);
    expect(review.lines[0]).toMatchObject({ previousQuantity: 2, quantity: 3 });
    expect(review.plan.rows[0].quantity).toBe(3);
    expect(setRowQuantity(priced, 9).quantity).toBe(4);
  });

  it("tracks live quantity until an unedited order disappears", () => {
    const [row] = pricedRows(1);
    const order = makeOrder({ itemUrlName: row.slug });
    const [listed] = attachExistingOrders([row], [order]);
    const [changed] = attachExistingOrders([listed], [{ ...order, quantity: 1 }]);
    expect(changed.quantity).toBe(1);
    expect(attachExistingOrders([changed], [])[0].quantity).toBe(row.verdict.safe);
  });

  it("reviews a safe decrease and restores only the live quantity when protection loosens", () => {
    const [row] = pricedRows(1);
    const orders = [makeOrder({ itemUrlName: row.slug, quantity: 4, platinum: 5 })];
    const protectedContext = buildSafetyContext({
      itemDb: {},
      settings: { spareDefault: 3, spares: {}, locks: [], setKeep: [] },
    });
    const [listed] = attachExistingOrders([row], orders);
    const [trimmed] = reverifyRows([listed], protectedContext);
    expect(trimmed).toMatchObject({ verdict: { safe: 2 }, quantity: 2 });
    expect(attachExistingOrders(reverifyRows([row], protectedContext), orders)[0].quantity).toBe(2);
    const review = buildListingReview([trimmed], 1, orders, 60, true);
    expect(review.lines[0]).toMatchObject({ previousQuantity: 4, quantity: 2 });
    expect(review.plan.rows[0].quantity).toBe(2);
    expect(reverifyRows([trimmed], EMPTY_CTX)[0].quantity).toBe(4);
  });

  it("reads a bulk order at its per-item price on both sides of the book", () => {
    const items = [makeItem("Lex Prime Barrel")];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    const bulk = (platinum: number, perTrade: number, userName: string): PricingListing => ({
      platinum,
      unitPlatinum: Math.round((platinum / perTrade) * 100) / 100,
      quantity: perTrade * 4,
      status: "ingame",
      userName,
    });
    const row = attachMarketData(
      rows[0],
      [bulk(97, 6, "bulkSeller"), ...sellBook(20)],
      [bulk(97, 6, "bulkBuyer"), ...sellBook(20)],
      [],
    );

    expect(row.market?.lowestSell).toBe(16.17);
    expect(row.market?.highestBuy).toBe(20);
    expect(row.market?.spread).toBeCloseTo(-3.83, 2);
    expect(applyStrategy(row, { id: "match-cheapest" }, null).suggestion?.price).toBe(16);
  });

  it("keeps the suggestion in our own listing units when we sell in bulk", () => {
    const items = [makeItem("Lex Prime Barrel")];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    const order = makeOrder({ platinum: 100, perTrade: 6 });
    const row = attachMarketData(rows[0], sellBook(20, 21, 22), null, [order]);

    expect(row.existingOrder?.perTrade).toBe(6);
    expect(applyStrategy(row, { id: "match-cheapest" }, null).suggestion?.price).toBe(120);
  });

  it("manual price wins over suggestion, which wins over the existing listing", () => {
    const items = [makeItem("Lex Prime Barrel")];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    let row = attachMarketData(rows[0], sellBook(28, 28, 29), null, [makeOrder()]);
    expect(effectivePrice(row)).toBe(30);
    row = applyStrategy(row, { id: "match-cheapest" }, null);
    expect(effectivePrice(row)).toBe(28);
    row = { ...row, manualPrice: 33 };
    expect(effectivePrice(row)).toBe(33);
  });

  it("excludes unselected rows and unacknowledged overrides from the plan", () => {
    const items = [
      makeItem("Boltor", { inventoryGroup: "equipment", amount: 2 }),
      makeItem("Lex Prime Barrel"),
    ];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor(
        { name: "Boltor", slug: "boltor" },
        { name: "Lex Prime Barrel", slug: "lex_prime_barrel" },
      ),
    );
    const overriding = {
      ...setRowQuantity(attachMarketData(rows[0], sellBook(10), null, []), 2),
      selected: true,
      manualPrice: 10,
    };
    const unselected = { ...attachMarketData(rows[1], sellBook(10), null, []), manualPrice: 10 };
    expect(buildPlanFromRows([overriding, unselected], 1).plan.rows).toHaveLength(0);

    const acked = acknowledgeRowOverride(overriding, 5);
    expect(
      overrideNeededCount([
        overriding,
        acked,
        { ...overriding, selected: false },
        { ...overriding, quantity: 0 },
        { ...unselected, selected: true },
      ]),
    ).toBe(1);
    const { plan } = buildPlanFromRows([acked, unselected], 1);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0].override).toEqual({
      acknowledgedAt: 5,
      reasonKeys: ["inventory.safety.reason.lastCopy"],
    });
  });

  it("skips matching live orders only when orders are ready", () => {
    const row = {
      ...pricedRows(1)[0],
      manualPrice: null,
      existingOrder: { id: "live", platinum: 30, quantity: 5, perTrade: 1 },
    };
    expect(rowListedUnchanged(row, true)).toBe(true);
    expect(rowListedUnchanged(row, false)).toBe(false);
    expect(buildPlanFromRows([row], 1, [], undefined, true).plan.rows).toEqual([]);
    expect(buildPlanFromRows([row], 1, [], undefined, false).plan.rows).toHaveLength(1);
    expect(planTotals([row], undefined, false)).toMatchObject({ rows: 1, unchangedRows: 0 });
    expect(
      planTotals(
        [row, { ...row, selected: false }, { ...row, verdict: { ...row.verdict, safe: 0 } }],
        undefined,
        true,
      ),
    ).toMatchObject({ rows: 0, unchangedRows: 1, updateRows: 0, units: 0, platinum: 0 });
  });

  it("sends quantity-only and price-only updates", () => {
    const [first, second] = pricedRows(2);
    const existingOrder = { id: "live", platinum: 5, quantity: 2, perTrade: 1 };
    const rows = [
      setRowQuantity({ ...first, existingOrder }, 5),
      { ...second, manualPrice: 8, existingOrder: { ...existingOrder, id: "other", quantity: 5 } },
    ];
    expect(buildPlanFromRows(rows, 1, [], undefined, true).plan.rows).toMatchObject([
      { mode: "update", quantity: 5, platinum: 5 },
      { mode: "update", quantity: 5, platinum: 8 },
    ]);
  });

  it("takes the first 100 eligible rows in table order and totals only that batch", () => {
    const rows = pricedRows(104).reverse();
    const existingOrder = { id: "live", platinum: 5, quantity: 5, perTrade: 1 };
    rows[0].existingOrder = existingOrder;
    rows[1].selected = false;
    rows[2].existingOrder = { ...existingOrder, id: "other", quantity: 2 };
    rows[2].manualPrice = 8;
    rows[102].manualPrice = 100;
    rows[103].existingOrder = { ...existingOrder, id: "later", quantity: 1 };
    const { plan, eligibleCount, remaining } = buildPlanFromRows(rows, 1, [], undefined, true);
    expect(plan.rows.map((row) => row.rowId)).toEqual(rows.slice(2, 102).map((row) => row.rowId));
    expect(eligibleCount).toBe(102);
    expect(remaining).toBe(2);
    expect(planTotals(rows, undefined, true)).toEqual({
      rows: 102,
      unchangedRows: 1,
      batchRows: 100,
      newRows: 99,
      updateRows: 1,
      units: 500,
      platinum: 99 * 5 * 5 + 5 * 8,
    });
  });

  it("keeps placed items ticked and offers only the next batch after refreshing orders", () => {
    const rows = pricedRows(WORKBENCH_MAX_ROWS_PER_RUN + 1);
    const first = buildPlanFromRows(rows, 1, [], undefined, true);
    const orders = first.plan.rows.map((row) =>
      makeOrder({
        id: row.rowId,
        itemUrlName: row.slug,
        itemName: row.itemName,
        quantity: row.quantity,
        platinum: row.platinum,
      }),
    );
    const refreshed = attachExistingOrders(rows, orders);
    expect(refreshed.every((row) => row.selected)).toBe(true);
    expect(planTotals(refreshed, undefined, true)).toMatchObject({
      unchangedRows: WORKBENCH_MAX_ROWS_PER_RUN,
      batchRows: 1,
      newRows: 1,
    });
    const next = buildPlanFromRows(refreshed, 2, orders, undefined, true);
    expect(next.plan.rows.map((row) => row.rowId)).toEqual([
      rows[WORKBENCH_MAX_ROWS_PER_RUN].rowId,
    ]);
    expect(next.remaining).toBe(0);
  });

  it("accepts a selection of exactly the per-run cap", () => {
    expect(WORKBENCH_MAX_ROWS_PER_RUN).toBe(100);
    const { plan, remaining } = buildPlanFromRows(pricedRows(WORKBENCH_MAX_ROWS_PER_RUN), 1);
    expect(remaining).toBe(0);
    expect(plan.rows).toHaveLength(WORKBENCH_MAX_ROWS_PER_RUN);
  });

  it("gives two plans built in the same millisecond distinct ids", () => {
    const built = buildQueueRows(
      [makeItem("Lex Prime Barrel")],
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    const row = { ...built[0], selected: true, manualPrice: 5 };
    const first = buildPlanFromRows([row], 1000).plan;
    const second = buildPlanFromRows([row], 1000).plan;
    expect(first.planId).not.toBe(second.planId);
    expect(parseWorkbenchPlan(first)?.planId).toBe(first.planId);
    expect(parseWorkbenchPlan(second)?.planId).toBe(second.planId);
  });

  it("captures the safety snapshot from the live context, not the stale queue", () => {
    const items = [makeItem("Lex Prime Barrel")];
    const rows = buildQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    expect(rows[0].verdict.safe).toBe(5);

    const lockedCtx = buildSafetyContext({
      itemDb: {},
      settings: {
        spareDefault: 0,
        spares: {},
        locks: [rows[0].item.internalName],
        setKeep: [],
      },
    });
    const snapshot = captureSafetySnapshot(rows, lockedCtx, 42);
    expect(snapshot.rows[rows[0].rowId]).toEqual({ safe: 0, total: 5 });
    expect(snapshot.capturedAt).toBe(42);
  });

  it("resolves slugs via the catalog gameRef before the display name", () => {
    const item = makeItem("Renamed Thing");
    const lookup: WfmItemsLookup = {
      [item.internalName.toLowerCase()]: {
        url_name: "real_slug",
        item_name: "Something Else (Key)",
        gameRef: item.internalName,
      },
    };
    expect(resolveQueueSlug(item, lookup)).toBe("real_slug");
    expect(resolveQueueSlug(makeItem("Absent"), lookup)).toBeNull();
  });

  it("refuses a catalog record whose gameRef names a different item", () => {
    const item = makeItem("Collision");
    const lookup: WfmItemsLookup = {
      [item.internalName.toLowerCase()]: {
        url_name: "other_slug",
        item_name: "Other Thing",
        gameRef: "/Lotus/Test/SomethingElse",
      },
      collision: { url_name: "collision", item_name: "Collision", gameRef: null },
    };
    expect(resolveQueueSlug(item, lookup)).toBe("collision");
  });

  it("derives relic subtype from the row name", () => {
    expect(relicSubtypeFor(makeItem("Lith A1 Radiant", { inventoryGroup: "relics" }))).toBe(
      "radiant",
    );
    expect(relicSubtypeFor(makeItem("Lith A1", { inventoryGroup: "relics" }))).toBe("intact");
    expect(relicSubtypeFor(makeItem("Lex Prime Barrel"))).toBeNull();
  });
});

describe("inventory selection join", () => {
  it("keys a row by its inventoryKey, falling back to the internal name", () => {
    expect(selectionKeyFor(makeItem("Serration", { inventoryKey: "serration#r5" }))).toBe(
      "serration#r5",
    );
    expect(selectionKeyFor(makeItem("Lex Prime Barrel"))).toBe("/Lotus/Test/LexPrimeBarrel");
    expect(selectionKeyFor(makeItem("Blank", { inventoryKey: "  " }))).toBe("/Lotus/Test/Blank");
  });

  it("reports only queue-eligible rows as selectable", () => {
    const sellable = makeItem("Lex Prime Barrel", { inventoryKey: "lex#0" });
    const unknown = makeItem("Unknown Thing");
    const empty = makeItem("Sold Out", { amount: 0 });
    const keys = eligibleSelectionKeys(
      [sellable, unknown, empty],
      EMPTY_CTX,
      lookupFor(
        { name: "Lex Prime Barrel", slug: "lex_prime_barrel" },
        { name: "Sold Out", slug: "sold_out" },
      ),
    );
    expect([...keys]).toEqual(["lex#0"]);
  });

  it("skips an inventory row whose name is not a string instead of throwing", () => {
    const broken = makeItem("Broken", { name: 117 as unknown as string, inventoryKey: "broken#0" });
    const sellable = makeItem("Lex Prime Barrel", { inventoryKey: "lex#0" });
    const lookup = lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" });

    expect([...eligibleSelectionKeys([broken, sellable], EMPTY_CTX, lookup)]).toEqual(["lex#0"]);
    expect(resolveQueueSlug(broken, lookup)).toBeNull();
  });

  it("builds the queue from the ticked keys only and pre-ticks every row", () => {
    const items = [
      makeItem("Lex Prime Barrel", { inventoryKey: "lex#0" }),
      makeItem("Boltor Prime Receiver", { inventoryKey: "boltor#0" }),
    ];
    const lookup = lookupFor(
      { name: "Lex Prime Barrel", slug: "lex_prime_barrel" },
      { name: "Boltor Prime Receiver", slug: "boltor_prime_receiver" },
    );
    const rows = buildSelectedQueueRows(items, EMPTY_CTX, lookup, new Set(["boltor#0"]));
    expect(rows.map((row) => row.slug)).toEqual(["boltor_prime_receiver"]);
    expect(rows[0].selected).toBe(true);
  });

  it("keeps every rank row of one selected item", () => {
    const items = [
      makeItem("Serration", { inventoryGroup: "mods", rank: 0, inventoryKey: "serration" }),
      makeItem("Serration", { inventoryGroup: "mods", rank: 10, inventoryKey: "serration" }),
    ];
    const rows = buildSelectedQueueRows(
      items,
      EMPTY_CTX,
      lookupFor({ name: "Serration", slug: "serration" }),
      new Set(["serration"]),
    );
    expect(rows.map((row) => row.rank)).toEqual([0, 10]);
  });

  it("ignores an empty selection", () => {
    const rows = buildSelectedQueueRows(
      [makeItem("Lex Prime Barrel")],
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
      new Set(),
    );
    expect(rows).toEqual([]);
  });
});

describe("workbench queue merge across a reopen", () => {
  const LOOKUP = lookupFor(
    { name: "Lex Prime Barrel", slug: "lex_prime_barrel" },
    { name: "Boltor Prime Receiver", slug: "boltor_prime_receiver" },
  );

  function selectedRows(names: string[], selection: string[]): WorkbenchQueueRow[] {
    const items = names.map((name) => makeItem(name, { inventoryKey: name }));
    return buildSelectedQueueRows(items, EMPTY_CTX, LOOKUP, new Set(selection));
  }

  it("restores the fetched book, suggestion and manual price for an unchanged selection", () => {
    const before = selectedRows(["Lex Prime Barrel"], ["Lex Prime Barrel"]);
    let priced = attachMarketData(before[0], sellBook(30, 34, 40), null, []);
    priced = applyStrategy(priced, { id: "cheapest-minus-one" }, null);
    priced = { ...priced, manualPrice: 27 };
    priced = setRowQuantity(priced, 3);

    const rebuilt = selectedRows(["Lex Prime Barrel"], ["Lex Prime Barrel"]);
    const merged = mergeQueueRows([priced], rebuilt);
    expect(merged).toHaveLength(1);
    expect(merged[0].sellBook).toEqual(priced.sellBook);
    expect(merged[0].market?.lowestSell).toBe(30);
    expect(merged[0].suggestion?.price).toBe(29);
    expect(merged[0].manualPrice).toBe(27);
    expect(merged[0].quantity).toBe(3);
    expect(attachExistingOrders(merged, [makeOrder()])[0].quantity).toBe(3);
  });

  it("rebuilds only the changed rows and drops the deselected ones", () => {
    const before = selectedRows(
      ["Lex Prime Barrel", "Boltor Prime Receiver"],
      ["Lex Prime Barrel", "Boltor Prime Receiver"],
    );
    const cached = before.map((row) => attachMarketData(row, sellBook(20, 25), null, []));

    const rebuilt = selectedRows(
      ["Lex Prime Barrel", "Boltor Prime Receiver"],
      ["Boltor Prime Receiver"],
    );
    const merged = mergeQueueRows(cached, rebuilt);
    expect(merged.map((row) => row.slug)).toEqual(["boltor_prime_receiver"]);
    expect(merged[0].sellBook).not.toBeNull();
  });

  it("keeps a fresh row untouched when nothing was cached for it", () => {
    const rebuilt = selectedRows(["Lex Prime Barrel"], ["Lex Prime Barrel"]);
    const merged = mergeQueueRows([], rebuilt);
    expect(merged[0].sellBook).toBeNull();
    expect(merged[0].suggestion).toBeNull();
  });

  it("re-reads the existing order instead of carrying the cached one", () => {
    const before = selectedRows(["Lex Prime Barrel"], ["Lex Prime Barrel"]);
    const cached = attachMarketData(before[0], sellBook(30), null, [makeOrder({ platinum: 31 })]);
    expect(cached.existingOrder?.platinum).toBe(31);

    const rebuilt = selectedRows(["Lex Prime Barrel"], ["Lex Prime Barrel"]).map((row) =>
      attachMarketData(row, null, null, []),
    );
    expect(mergeQueueRows([cached], rebuilt)[0]).toMatchObject({
      existingOrder: null,
      quantity: rebuilt[0].verdict.safe,
      quantityEdited: false,
    });
    const listed = attachExistingOrders(rebuilt, [makeOrder({ quantity: 1 })]);
    expect(mergeQueueRows([cached], listed)[0].quantity).toBe(1);
  });

  it("drops an acknowledgement the fresh verdict no longer covers", () => {
    const items = [makeItem("Boltor", { inventoryGroup: "equipment", amount: 2 })];
    const built = buildQueueRows(items, EMPTY_CTX, lookupFor({ name: "Boltor", slug: "boltor" }));
    const acknowledged = acknowledgeRowOverride(setRowQuantity(built[0], 2), 123);
    expect(acknowledged.overrideAcknowledged).toBe(true);

    const same = mergeQueueRows(
      [acknowledged],
      buildQueueRows(items, EMPTY_CTX, lookupFor({ name: "Boltor", slug: "boltor" })),
    );
    expect(same[0].quantity).toBe(2);
    expect(same[0].overrideAcknowledged).toBe(true);

    const fewer = buildQueueRows(
      [makeItem("Boltor", { inventoryGroup: "equipment", amount: 1 })],
      EMPTY_CTX,
      lookupFor({ name: "Boltor", slug: "boltor" }),
    );
    const narrowed = mergeQueueRows([acknowledged], fewer);
    expect(narrowed[0].quantity).toBe(1);
    expect(narrowed[0].overrideAcknowledged).toBe(false);
  });
});

describe("sales floor", () => {
  function suggested(price: number, row = pricedRows(1)[0]): WorkbenchQueueRow {
    const withBook = attachMarketData(row, sellBook(price), null, []);
    return applyStrategy(
      { ...withBook, manualPrice: null, salesMedian48h: 100 },
      { id: "match-cheapest" },
      null,
    );
  }

  it("reports only the first skip reason for each ticked positive quantity", () => {
    const rows = pricedRows(6);
    for (const row of rows)
      Object.assign(row, { verdict: { ...row.verdict, safe: 0 }, quantityEdited: true });
    rows[0].manualPrice = null;
    rows[1] = suggested(5, rows[1]);
    rows[2].existingOrder = { id: "a", quantity: rows[2].quantity, platinum: 5, perTrade: 1 };
    rows[3].existingOrder = { id: "b", quantity: rows[3].quantity, platinum: 5, perTrade: 1 };
    rows[3] = acknowledgeRowOverride(rows[3], 1);
    rows[4].selected = false;
    rows[5].quantity = 0;
    const review = buildListingReview(rows, 2, [], 60, true);
    expect(review.plan.rows).toEqual([]);
    expect(review.skipped).toEqual([
      { rowId: "r0", itemName: "Item 0", reason: "no-price" },
      { rowId: "r1", itemName: "Item 1", reason: "held" },
      { rowId: "r2", itemName: "Item 2", reason: "protected" },
      { rowId: "r3", itemName: "Item 3", reason: "unchanged" },
    ]);
    const allowed = buildListingReview([acknowledgeRowOverride(rows[2], 1)], 2, [], 60, false);
    const override = allowed.plan.rows[0].override;
    expect(override).toBeDefined();
    expect(Object.isFrozen(override)).toBe(true);
    expect(Object.isFrozen(override?.reasonKeys)).toBe(true);
  });

  it("keeps pricing pending until all loads are idle and pricing inputs are valid", () => {
    const idle = {
      medianLoads: 0,
      salesLoads: 0,
      awaitingSales: 0,
      applyPending: false,
      marketLoading: false,
      inputsInvalid: false,
    };
    expect(pricingLoadsPending(idle)).toBe(false);
    expect(pricingLoadsPending({ ...idle, medianLoads: 1 })).toBe(true);
    expect(pricingLoadsPending({ ...idle, salesLoads: 1 })).toBe(true);
    expect(pricingLoadsPending({ ...idle, awaitingSales: 1 })).toBe(true);
    expect(pricingLoadsPending({ ...idle, applyPending: true })).toBe(true);
    expect(pricingLoadsPending({ ...idle, marketLoading: true })).toBe(true);
    expect(pricingLoadsPending({ ...idle, inputsInvalid: true })).toBe(true);
  });

  it("preserves a manual price when the strategy and order book change", () => {
    const row = { ...suggested(20), manualPrice: 33 };
    const updated = attachMarketData(row, sellBook(40), null, []);
    const repriced = applyStrategy(updated, { id: "cheapest-minus-one" }, null);
    expect(repriced.suggestion?.price).toBe(39);
    expect(repriced.manualPrice).toBe(33);
    expect(effectivePrice(repriced)).toBe(33);
  });

  it("rounds manual prices and clears missing or sub-unit prices", () => {
    const row = setRowManualPrice(suggested(20), 12.6);
    expect(row.manualPrice).toBe(13);
    for (const price of [0, -1, null, 0.9]) {
      expect(setRowManualPrice(row, price).manualPrice).toBeNull();
    }
  });

  it("keeps confirmation when the effective price stays the same", () => {
    const confirmed = acknowledgeSalesFloor(suggested(20));
    const manual = setRowManualPrice(confirmed, 19.6);
    expect(manual.salesFloorAcknowledgedPrice).toBe(20);
    expect(setRowManualPrice(manual, null).salesFloorAcknowledgedPrice).toBe(20);
  });

  it("drops confirmation on a price change even if the old price returns", () => {
    const confirmed = acknowledgeSalesFloor(suggested(20));
    const changed = setRowManualPrice(confirmed, 25);
    expect(changed.salesFloorAcknowledgedPrice).toBeNull();
    const restored = setRowManualPrice(changed, null);
    expect(effectivePrice(restored)).toBe(20);
    expect(restored.salesFloorAcknowledgedPrice).toBeNull();
    expect(rowHeldBySalesFloor(restored)).toBe(true);
  });

  it("flags a finished sales check without a reference and keeps the row executable", () => {
    const row = suggested(20);
    const missing = { ...row, salesMedian48h: null };
    expect(rowSalesFloorUnchecked(missing, DEFAULT_SALES_FLOOR_PERCENT, false)).toBe(true);
    expect(rowSalesFloorUnchecked(missing, DEFAULT_SALES_FLOOR_PERCENT, true)).toBe(false);
    expect(rowSalesFloorUnchecked(row, DEFAULT_SALES_FLOOR_PERCENT, false)).toBe(false);
    expect(rowSalesFloorUnchecked(missing, 0, false)).toBe(false);
    expect(
      rowSalesFloorUnchecked({ ...missing, manualPrice: 20 }, DEFAULT_SALES_FLOOR_PERCENT, false),
    ).toBe(false);
    expect(
      rowSalesFloorUnchecked({ ...missing, suggestion: null }, DEFAULT_SALES_FLOOR_PERCENT, false),
    ).toBe(false);
    expect(heldSelectedRows([missing])).toEqual([]);
    expect(buildPlanFromRows([missing], 1).plan.rows).toHaveLength(1);
  });

  it("holds a capped target-margin price below the sales floor until confirmed", () => {
    const row = attachMarketData(pricedRows(1)[0], sellBook(30, 31, 32), null, []);
    const priced = applyStrategy(
      {
        ...row,
        manualPrice: null,
        existingOrder: { id: "a", quantity: row.quantity, platinum: 50, perTrade: 1 },
        salesMedian48h: 100,
      },
      { id: "target-margin", costPlat: 5, marginPercent: 20 },
      null,
    );
    expect(rowHeldBySalesFloor(priced, 60)).toBe(true);
    const review = buildListingReview([priced], 1, [], 60, true);
    expect(review.plan.rows).toEqual([]);
    expect(review.skipped).toMatchObject([{ rowId: "r0", reason: "held" }]);

    const confirmed = acknowledgeSalesFloor(priced, 60);
    expect(rowHeldBySalesFloor(confirmed, 60)).toBe(false);
    expect(buildListingReview([confirmed], 1, [], 60, true).plan.rows).toMatchObject([
      { rowId: "r0", platinum: 43 },
    ]);
  });

  it("holds only the cheap suggestion and leaves the rest of the run executable", () => {
    const [first, second] = pricedRows(2);
    const cheap = suggested(20, first);
    const normal = suggested(80, second);
    const rows = [cheap, normal];
    expect(rowWarnings(cheap)).toContain("below-sales");
    expect(heldSelectedRows(rows)).toEqual([cheap]);
    expect(unpricedSelectedRows(rows)).toEqual([]);
    expect(buildPlanFromRows(rows, 1).plan.rows).toMatchObject([{ rowId: "r1", platinum: 80 }]);
    expect(planTotals(rows)).toEqual({
      rows: 1,
      batchRows: 1,
      newRows: 1,
      updateRows: 0,
      unchangedRows: 0,
      units: normal.quantity,
      platinum: 80 * normal.quantity,
    });

    const confirmed = acknowledgeSalesFloor(cheap);
    expect(confirmed.salesFloorAcknowledgedPrice).toBe(20);
    expect(rowBelowSalesFloor(confirmed)).toBe(true);
    expect(rowWarnings(confirmed)).not.toContain("below-sales");
    expect(buildPlanFromRows([confirmed, normal], 1).plan.rows).toHaveLength(2);
    expect(planTotals([confirmed, normal]).rows).toBe(2);
    expect(rowHeldBySalesFloor(clearSalesFloorAcknowledgement(confirmed))).toBe(true);
  });

  it("keeps confirmation across a merge but requires it again after repricing", () => {
    const confirmed = acknowledgeSalesFloor(suggested(20));
    const [merged] = mergeQueueRows([confirmed], pricedRows(1));
    expect(merged.salesMedian48h).toBe(100);
    expect(merged.salesFloorAcknowledgedPrice).toBe(20);
    const repriced = applyStrategy(merged, { id: "cheapest-minus-one" }, null);
    expect(repriced.salesFloorAcknowledgedPrice).toBeNull();
    expect(rowHeldBySalesFloor(repriced)).toBe(true);
    const changed = { ...merged, suggestion: repriced.suggestion };
    expect(rowHeldBySalesFloor(changed)).toBe(true);
    expect(mergeQueueRows([changed], pricedRows(1))[0].salesFloorAcknowledgedPrice).toBeNull();
    const [stale] = dropStaleMarketData([merged]);
    expect(stale.salesMedian48h).toBeNull();
    expect(stale.salesFloorAcknowledgedPrice).toBeNull();
  });

  it("exempts manual prices and existing order fallbacks", () => {
    const row = suggested(20);
    const manual = { ...row, manualPrice: 20 };
    expect(rowHeldBySalesFloor(manual)).toBe(false);
    expect(acknowledgeSalesFloor(manual)).toBe(manual);
    const [fallback] = attachExistingOrders(
      [{ ...row, suggestion: null }],
      [makeOrder({ itemUrlName: row.slug })],
    );
    expect(effectivePrice(fallback)).toBe(30);
    expect(rowHeldBySalesFloor(fallback)).toBe(false);
  });

  it("compares unit prices strictly below the configured percentage", () => {
    const row = suggested(60);
    expect(DEFAULT_SALES_FLOOR_PERCENT).toBe(60);
    expect(rowHeldBySalesFloor(row)).toBe(false);
    expect(rowHeldBySalesFloor(row, 70)).toBe(true);
    expect(rowHeldBySalesFloor(acknowledgeSalesFloor(row, 70), 70)).toBe(false);
    const [bundle] = attachExistingOrders(
      [row],
      [makeOrder({ itemUrlName: row.slug, perTrade: 3 })],
    );
    expect(rowHeldBySalesFloor(bundle)).toBe(true);
    expect(heldSelectedRows([{ ...bundle, selected: false }, setRowQuantity(bundle, 0)])).toEqual(
      [],
    );
  });

  it("ignores missing or invalid medians and allows disabling the floor", () => {
    const row = suggested(20);
    for (const salesMedian48h of [null, 0, -1, NaN, Infinity]) {
      expect(rowHeldBySalesFloor({ ...row, salesMedian48h })).toBe(false);
    }
    for (const percent of [0, -1, NaN, Infinity]) {
      expect(heldSelectedRows([row], percent)).toEqual([]);
      expect(rowWarnings(row, percent)).not.toContain("below-sales");
      expect(buildPlanFromRows([row], 1, [], percent).plan.rows).toHaveLength(1);
      expect(planTotals([row], percent).rows).toBe(1);
    }
  });
});

describe("pricing gate and own-order join", () => {
  function priced(strategy: Parameters<typeof applyStrategy>[1]): WorkbenchQueueRow {
    const rows = buildQueueRows(
      [makeItem("Lex Prime Barrel")],
      EMPTY_CTX,
      lookupFor({ name: "Lex Prime Barrel", slug: "lex_prime_barrel" }),
    );
    const withBook = attachMarketData(rows[0], sellBook(40, 45, 50), null, []);
    return { ...applyStrategy(withBook, strategy, null), selected: true };
  }

  it("manual leaves every row unpriced instead of asking 1p for it", () => {
    const row = priced({ id: "manual" });
    expect(row.suggestion?.price).toBeNull();
    expect(effectivePrice(row)).toBeNull();
    expect(rowWarnings(row)).toContain("no-price");
    expect(unpricedSelectedRows([row])).toHaveLength(1);
    expect(buildPlanFromRows([row], 1000).plan.rows).toHaveLength(0);
  });

  it("target-margin with no cost entered leaves the row unpriced", () => {
    const row = priced({ id: "target-margin", costPlat: 0, marginPercent: 20 });
    expect(row.suggestion?.price).toBeNull();
    expect(unpricedSelectedRows([row])).toHaveLength(1);
    expect(planTotals([row]).rows).toBe(0);
  });

  it("a median strategy prices past a 1p seller and gates a row without a median", () => {
    const rows = buildQueueRows(
      [makeItem("Parallax Set")],
      EMPTY_CTX,
      lookupFor({ name: "Parallax Set", slug: "parallax_set" }),
    );
    const withBook = attachMarketData(rows[0], sellBook(1, 180, 190), null, []);
    const config = { id: "median-48h", offsetPlat: -1 } as const;
    const row = {
      ...applyStrategy(withBook, config, null, undefined, { median: 185, days: null }),
      selected: true,
    };
    expect(row.suggestion?.price).toBe(184);
    expect(buildPlanFromRows([row], 1000).plan.rows[0].platinum).toBe(184);

    const blind = { ...applyStrategy(withBook, config, null), selected: true };
    expect(blind.suggestion?.price).toBeNull();
    expect(unpricedSelectedRows([blind])).toHaveLength(1);
  });

  it("a typed manual price clears the gate", () => {
    const row = { ...priced({ id: "manual" }), manualPrice: 44 };
    expect(unpricedSelectedRows([row])).toHaveLength(0);
    expect(buildPlanFromRows([row], 1000).plan.rows[0].platinum).toBe(44);
  });

  it("re-arms the price gate for a strategy price whose order book went stale", () => {
    const row = priced({ id: "cheapest-minus-one" });
    expect(unpricedSelectedRows([row])).toHaveLength(0);

    const [stale] = dropStaleMarketData([row]);
    expect(unpricedSelectedRows([stale])).toHaveLength(1);
    expect(rowWarnings(stale)).toContain("no-listing-data");
    expect(unpricedSelectedRows([{ ...stale, manualPrice: 44 }])).toHaveLength(0);
  });

  it("ignores unselected and zero-quantity rows in the price gate", () => {
    const row = priced({ id: "manual" });
    expect(unpricedSelectedRows([{ ...row, selected: false }])).toHaveLength(0);
    expect(unpricedSelectedRows([setRowQuantity(row, 0)])).toHaveLength(0);
  });

  it("re-joins rows to a retried own-order fetch without losing market data", () => {
    const row = priced({ id: "match-cheapest" });
    expect(row.existingOrder).toBeNull();

    const [rejoined] = attachExistingOrders([row], [makeOrder()]);
    expect(rejoined.existingOrder).toEqual({
      id: "order-1",
      platinum: 30,
      quantity: 2,
      perTrade: 1,
    });
    expect(rejoined.sellBook).toBe(row.sellBook);
    expect(rejoined.market).toBe(row.market);
    expect(buildPlanFromRows([rejoined], 1000).plan.rows[0].mode).toBe("update");
  });

  it("records the pre-run own-order ids on the plan", () => {
    const row = priced({ id: "match-cheapest" });
    const { plan } = buildPlanFromRows([row], 1000, [makeOrder({ id: "pre-1" })]);
    expect(plan.knownOrderIds).toEqual(["pre-1"]);
    expect(buildPlanFromRows([row], 1000).plan.knownOrderIds).toBeUndefined();
  });
});

describe("relic subtype identity", () => {
  const RELIC_DB: Record<string, ItemDbEntry> = {};

  function relicRow(uniqueName: string): WorkbenchQueueRow {
    const item = makeItem("Axi A1 Relic", {
      internalName: uniqueName,
      inventoryGroup: "relics",
      amount: 3,
    });
    const rows = buildQueueRows(
      [item],
      buildSelectionSafetyContext({
        itemDb: RELIC_DB,
        settings: { spareDefault: 0, spares: {}, locks: [], setKeep: [] },
        mastery: null,
        pins: [],
      }),
      lookupFor({ name: "Axi A1 Relic", slug: "axi_a1_relic" }),
    );
    return rows[0];
  }

  it("reads the refinement off the uniqueName, not the refinement-free name", () => {
    expect(relicRow("/Lotus/Relics/AxiA1Radiant").subtype).toBe("radiant");
    expect(relicRow("/Lotus/Relics/AxiA1Intact").subtype).toBe("intact");
  });

  it("decodes DE colour suffixes with or without the relic database", () => {
    const item = makeItem("Axi A1 Relic", {
      internalName: "/Lotus/Types/Game/Projections/T4VoidProjectionA1EPlatinum",
      inventoryGroup: "relics",
      amount: 1,
    });
    const resolve = (uniqueName: string): string | null =>
      uniqueName.endsWith("EPlatinum") ? "radiant" : null;
    const [row] = buildQueueRows(
      [item],
      EMPTY_CTX,
      lookupFor({ name: "Axi A1 Relic", slug: "axi_a1_relic" }),
      resolve,
    );
    expect(row.subtype).toBe("radiant");
    // Bulk sell can build its queue before the relic database has loaded.
    expect(relicSubtypeFor(item)).toBe("radiant");
    const { plan } = buildPlanFromRows([{ ...row, selected: true, manualPrice: 5 }], 1, []);
    expect(plan.rows[0]?.subtype).toBe("radiant");
  });

  it("never repoints two refinements of one relic at the same sell order", () => {
    const orders = [
      makeOrder({
        id: "intact-order",
        itemName: "Axi A1 Relic",
        itemUrlName: "axi_a1_relic",
        subtype: "intact",
      }),
      makeOrder({
        id: "radiant-order",
        itemName: "Axi A1 Relic",
        itemUrlName: "axi_a1_relic",
        subtype: "radiant",
      }),
    ];
    const intact = attachMarketData(relicRow("/Lotus/Relics/AxiA1Intact"), null, null, orders);
    const radiant = attachMarketData(relicRow("/Lotus/Relics/AxiA1Radiant"), null, null, orders);
    expect(intact.existingOrder?.id).toBe("intact-order");
    expect(radiant.existingOrder?.id).toBe("radiant-order");
  });

  it("keeps a rank-matched non-relic row on the untyped order", () => {
    const rows = buildQueueRows(
      [makeItem("Serration", { inventoryGroup: "mods", rank: 0, amount: 2 })],
      EMPTY_CTX,
      lookupFor({ name: "Serration", slug: "serration" }),
    );
    const row = attachMarketData(rows[0], null, null, [
      makeOrder({ id: "mod-order", itemUrlName: "serration", modRank: 0, subtype: null }),
    ]);
    expect(row.existingOrder?.id).toBe("mod-order");
  });
});

describe("selection safety context inputs", () => {
  const FRAME = "/Lotus/Powersuits/Volt/VoltPrime";
  const CHASSIS = "/Lotus/Types/Recipes/WarframeRecipes/VoltPrimeChassisComponent";
  const DB: Record<string, ItemDbEntry> = {
    [FRAME]: {
      name: "Volt Prime",
      masterable: true,
      components: [{ name: "Chassis", uniqueName: CHASSIS, itemCount: 2 }],
    },
    [CHASSIS]: { name: "Chassis", isBuildComponent: true, componentOf: FRAME },
  };
  const SETTINGS = { spareDefault: 0, spares: {}, locks: [], setKeep: [] };

  it.each([
    ["lock", { locks: [CHASSIS] }, 0],
    ["item spares", { spares: { [CHASSIS]: 3 } }, 2],
    ["keep set", { setKeep: [FRAME] }, 3],
    ["default spares", { spareDefault: 1 }, 4],
  ] as const)("clamps quantity when adding %s and keeps it after removal", (_, change, safe) => {
    const base = buildSafetyContext({ itemDb: DB, settings: SETTINGS });
    const item = makeItem("Volt Prime Chassis", { internalName: CHASSIS });
    const lookup = lookupFor({ name: item.name, slug: "volt_prime_chassis" });
    const [row] = buildQueueRows([item], base, lookup);
    const edited = setRowQuantity({ ...row, selected: true, manualPrice: 17 }, 5);
    const protectedContext = buildSafetyContext({
      itemDb: DB,
      settings: { ...SETTINGS, ...change },
    });
    const [clamped] = reverifyRows([edited], protectedContext);
    expect(edited).toMatchObject({ verdict: { safe: 5 }, quantity: 5 });
    expect(clamped).toMatchObject({
      verdict: { safe },
      quantity: safe,
      selected: true,
      manualPrice: 17,
    });
    expect(reverifyRows([clamped], base)[0]).toEqual({ ...edited, quantity: safe });
  });

  it("supplies mastery and pins, so no rule is left degraded", () => {
    const context = buildSelectionSafetyContext({
      itemDb: DB,
      settings: SETTINGS,
      mastery: { items: [], stats: {} as never },
      pins: [],
    });
    expect(context.degradedRules).toEqual([]);
  });

  it("reserves the parts a pinned mastery goal still needs", () => {
    const context = buildSelectionSafetyContext({
      itemDb: DB,
      settings: SETTINGS,
      mastery: { items: [], stats: {} as never },
      pins: [FRAME],
    });
    const verdict = safeToList({ internalName: CHASSIS, uniqueName: CHASSIS, amount: 3 }, context);
    expect(verdict).toMatchObject({ total: 3, reserved: 2, safe: 1 });
  });

  it("degrades the recipe rule rather than reserving everything without mastery data", () => {
    const context = buildSelectionSafetyContext({
      itemDb: DB,
      settings: SETTINGS,
      mastery: null,
      pins: [],
    });
    expect(context.degradedRules).toContain("unmasteredRecipe");
    expect(safeToList({ internalName: CHASSIS, amount: 3 }, context).reserved).toBe(0);
  });

  it("reads ownership off currentlyOwned, never off the mastery status", () => {
    const AKFRAME = "/Lotus/Powersuits/Volt/VoltPrimeTwin";
    const db: Record<string, ItemDbEntry> = {
      ...DB,
      [AKFRAME]: {
        name: "Volt Prime Twin",
        masterable: true,
        components: [{ name: "Volt Prime", uniqueName: FRAME, itemCount: 1 }],
      },
    };
    const contextFor = (currentlyOwned: boolean) =>
      buildSelectionSafetyContext({
        itemDb: db,
        settings: SETTINGS,
        mastery: {
          items: [
            makeItem("Volt Prime", { internalName: FRAME, status: "mastered", currentlyOwned }),
          ],
          stats: {} as never,
        },
        pins: [],
      });
    expect(safeToList({ internalName: CHASSIS, amount: 4 }, contextFor(false)).reserved).toBe(2);
    expect(safeToList({ internalName: CHASSIS, amount: 4 }, contextFor(true)).reserved).toBe(0);
  });

  it("drops the unmastered-recipe reservation once the goal is mastered", () => {
    const unmastered = buildSelectionSafetyContext({
      itemDb: DB,
      settings: SETTINGS,
      mastery: { items: [], stats: {} as never },
      pins: [],
    });
    expect(safeToList({ internalName: CHASSIS, amount: 3 }, unmastered).reserved).toBe(2);

    const mastered = buildSelectionSafetyContext({
      itemDb: DB,
      settings: SETTINGS,
      mastery: {
        items: [makeItem("Volt Prime", { internalName: FRAME, status: "mastered" })],
        stats: {} as never,
      },
      pins: [],
    });
    expect(safeToList({ internalName: CHASSIS, amount: 3 }, mastered).reserved).toBe(0);
  });
});

describe("workbench queue filtering", () => {
  function queueRow(name: string, overrides: Partial<WorkbenchQueueRow> = {}): WorkbenchQueueRow {
    const slug = name.toLowerCase().replace(/\s+/g, "_");
    const [row] = buildQueueRows([makeItem(name)], EMPTY_CTX, lookupFor({ name, slug }));
    return { ...row, ...overrides };
  }

  function priced(name: string, platinum: number): WorkbenchQueueRow {
    return attachMarketData(queueRow(name), sellBook(platinum), null, []);
  }

  const names = (rows: readonly WorkbenchQueueRow[]): string[] => rows.map((row) => row.itemName);

  it("matches the name filter case-insensitively and ignores surrounding space", () => {
    const rows = [priced("Lex Prime Barrel", 30), priced("Boltor Prime Receiver", 40)];
    expect(names(filterQueueRows(rows, { text: "  lex prime " }))).toEqual(["Lex Prime Barrel"]);
    expect(names(filterQueueRows(rows, { text: "PRIME" }))).toHaveLength(2);
    expect(filterQueueRows(rows, { text: "" })).toHaveLength(2);
    expect(filterQueueRows(rows)).toHaveLength(2);
  });

  it("applies each plat bound on its own and both together, inclusively", () => {
    const rows = [priced("Cheap Part", 10), priced("Mid Part", 30), priced("Dear Part", 90)];
    expect(names(filterQueueRows(rows, { plat: { min: 30, max: null } }))).toEqual([
      "Mid Part",
      "Dear Part",
    ]);
    expect(names(filterQueueRows(rows, { plat: { min: null, max: 30 } }))).toEqual([
      "Cheap Part",
      "Mid Part",
    ]);
    expect(names(filterQueueRows(rows, { plat: { min: 20, max: 40 } }))).toEqual(["Mid Part"]);
    expect(filterQueueRows(rows, { plat: NO_PLAT_RANGE })).toHaveLength(3);
  });

  it("judges a row on its effective price before the cheapest listing", () => {
    const row = { ...priced("Lex Prime Barrel", 20), manualPrice: 60 };
    expect(filterQueueRows([row], { plat: { min: 50, max: null } })).toHaveLength(1);
    expect(filterQueueRows([row], { plat: { min: null, max: 30 } })).toHaveLength(0);
  });

  it("drops a row with no price only once a bound is set, and counts it", () => {
    const rows = [queueRow("Blank Part"), priced("Cheap Part", 20)];
    expect(names(filterQueueRows(rows, { plat: NO_PLAT_RANGE }))).toEqual([
      "Blank Part",
      "Cheap Part",
    ]);
    expect(names(filterQueueRows(rows, { plat: { min: 1, max: null } }))).toEqual(["Cheap Part"]);
    expect(names(filterQueueRows(rows, { plat: { min: null, max: 999 } }))).toEqual(["Cheap Part"]);

    expect(unpricedHiddenCount(rows, { plat: { min: 1, max: null } })).toBe(1);
    expect(unpricedHiddenCount(rows, { plat: NO_PLAT_RANGE })).toBe(0);
    expect(unpricedHiddenCount(rows, { text: "cheap", plat: { min: 1, max: null } })).toBe(0);
  });

  it("splits rows by whether they are already listed", () => {
    const listed = attachMarketData(queueRow("Lex Prime Barrel"), null, null, [makeOrder()]);
    const rows = [listed, queueRow("Boltor Prime Receiver")];
    expect(names(filterQueueRows(rows, { listed: "listed" }))).toEqual(["Lex Prime Barrel"]);
    expect(names(filterQueueRows(rows, { listed: "unlisted" }))).toEqual(["Boltor Prime Receiver"]);
    expect(filterQueueRows(rows, { listed: "all" })).toHaveLength(2);
  });

  it("combines the filters and leaves the selection alone", () => {
    const rows = [
      { ...priced("Lex Prime Barrel", 30), selected: true },
      { ...priced("Lex Prime Receiver", 90), selected: false },
      { ...priced("Boltor Prime Barrel", 30), selected: true },
    ];
    const filtered = filterQueueRows(rows, {
      text: "lex",
      plat: { min: null, max: 50 },
      listed: "unlisted",
    });
    expect(names(filtered)).toEqual(["Lex Prime Barrel"]);
    expect(rows.map((row) => row.selected)).toEqual([true, false, true]);
  });
});

describe("workbench market loading", () => {
  it("retries only supplied rows with a book, no sales reference, and no pending load", () => {
    const [missing, loading, priced, noBook, unselected] = pricedRows(5);
    const book = sellBook(10);
    const targets = rowsMissingSalesReference(
      [
        { ...missing, sellBook: book },
        { ...loading, sellBook: book },
        { ...priced, sellBook: book, salesMedian48h: 12 },
        noBook,
        { ...unselected, sellBook: book, selected: false },
      ],
      (row) => row.rowId === loading.rowId,
    );
    expect(targets.map((row) => row.rowId)).toEqual([missing.rowId, unselected.rowId]);
  });

  it("writes only loaded sales references still owned by the settled token", () => {
    const settledToken = Promise.resolve();
    const replacementToken = Promise.resolve();
    const loadTokens = new Map([
      ["owned", settledToken],
      ["unloaded", settledToken],
      ["reassigned", replacementToken],
    ]);
    const loadedIds = ["owned", "reassigned", "cleared"];

    expect([...salesMedianWriteIds(loadedIds, loadTokens, settledToken, false)]).toEqual(["owned"]);
  });

  it("writes no sales references and schedules no retries after the modal closes", () => {
    const [loaded, unloaded] = pricedRows(2).map((row) => ({ ...row, sellBook: sellBook(40) }));
    const settledToken = Promise.resolve();
    const loadTokens = new Map([
      [loaded.rowId, settledToken],
      [unloaded.rowId, settledToken],
    ]);
    expect(salesMedianWriteIds([loaded.rowId], loadTokens, settledToken, true).size).toBe(0);

    loadTokens.clear();
    const ids = new Set([loaded.rowId, unloaded.rowId]);
    const isLoading = (row: WorkbenchQueueRow) => loadTokens.has(row.rowId);
    expect(rowsNeedingSalesMedianReload([loaded, unloaded], ids, isLoading, true, true)).toEqual(
      [],
    );
    expect(rowsNeedingSalesMedianReload([loaded, unloaded], ids, isLoading, false, false)).toEqual(
      [],
    );
  });

  it.each([
    { config: { id: "median-48h", offsetPlat: -2 } as const, prices: [48, 51] },
    { config: { id: "cheapest-minus-one" } as const, prices: [39, 39] },
  ])(
    "keeps loaded references and retries missing rows after switching to $config.id",
    async ({ config, prices }) => {
      let rows: WorkbenchQueueRow[] = pricedRows(2).map((row) => ({
        ...row,
        sellBook: sellBook(40),
        manualPrice: null,
      }));
      let finishFirstFetch!: (median: number) => void;
      const firstFetch = new Promise<number>((resolve) => {
        finishFirstFetch = resolve;
      });
      let finishRetryFetch!: (median: number) => void;
      const retryFetch = new Promise<number>((resolve) => {
        finishRetryFetch = resolve;
      });
      const fetch48h = vi
        .fn<(slug: string, rank: number | null) => Promise<number | null>>()
        .mockReturnValueOnce(firstFetch)
        .mockReturnValueOnce(retryFetch)
        .mockResolvedValue(null);
      const loader = createMedianLoader({ fetch48h, fetchHistory: vi.fn(), concurrency: 1 });
      const loadTokens = new Map<string, Promise<void>>();
      const generation = createApplyGeneration();
      const strategy = "median-48h";
      const isLoading = (row: WorkbenchQueueRow) => loadTokens.has(row.rowId);
      let retry: Promise<void> | undefined;

      async function load(targets: WorkbenchQueueRow[], isCancelled?: () => boolean) {
        if (targets.length === 0) return;
        const token = loader.load(strategy, targets, isCancelled);
        const ids = new Set(targets.map((row) => row.rowId));
        for (const id of ids) loadTokens.set(id, token);
        try {
          await token;
          const loadedIds = targets
            .filter((row) => loader.peek(strategy, row))
            .map((row) => row.rowId);
          const writeIds = salesMedianWriteIds(loadedIds, loadTokens, token, false);
          rows = rows.map((row) => {
            const reference = loader.peek(strategy, row);
            return reference && writeIds.has(row.rowId)
              ? { ...row, salesMedian48h: reference.median }
              : row;
          });
        } finally {
          for (const id of ids) {
            if (loadTokens.get(id) === token) loadTokens.delete(id);
          }
          const reload = rowsNeedingSalesMedianReload(
            rows,
            ids,
            isLoading,
            isCancelled?.() === true,
            false,
          );
          if (reload.length) retry = load(reload);
        }
      }

      const oldCancelled = generation.start();
      const oldTargets = vi.fn(() => rows);
      const oldApply = loadSalesReferencesForApply(rows, {
        getCurrentTargets: oldTargets,
        loadTokens,
        load: (targets) => load(targets, oldCancelled),
        isCancelled: oldCancelled,
      });
      const newCancelled = generation.start();
      const newApply = (async () => {
        if (config.id === strategy) {
          await loadSalesReferencesForApply(rows, {
            getCurrentTargets: () => rows,
            loadTokens,
            load: (targets) => load(targets, newCancelled),
            isCancelled: newCancelled,
          });
        } else {
          const targets = rowsMissingSalesReference(rows, isLoading);
          expect(targets).toEqual([]);
          void load(targets);
        }
        rows = rows.map((row) =>
          applyStrategy(row, config, null, undefined, loader.peek(config.id, row)),
        );
      })();

      expect(fetch48h.mock.calls.map(([slug]) => slug)).toEqual(["item_0"]);
      finishFirstFetch(50);
      await oldApply;

      expect(oldTargets).not.toHaveBeenCalled();
      expect(rows.map((row) => row.salesMedian48h)).toEqual([50, null]);
      expect(fetch48h.mock.calls.map(([slug]) => slug)).toEqual(["item_0", "item_1"]);
      expect([...loadTokens.keys()]).toEqual([rows[1].rowId]);

      finishRetryFetch(53);
      await Promise.all([newApply, retry]);
      expect(loadTokens.size).toBe(0);
      expect(rows.map((row) => row.salesMedian48h)).toEqual([50, 53]);
      expect(rows.map((row) => row.suggestion?.price)).toEqual(prices);
      expect(rows.every((row) => rowHeldBySalesFloor(row, 100))).toBe(true);
    },
  );

  it("targets every selected row with positive quantity and no order book", () => {
    const rows = pricedRows(134).map((row) => ({ ...row, quantity: 1 }));
    const targets = rowsNeedingMarketData([
      { ...rows[0], sellBook: sellBook(10) },
      { ...rows[1], selected: false },
      { ...rows[2], quantity: 0 },
      { ...rows[3], quantity: -1 },
      ...rows.slice(4),
    ]);
    expect(targets).toEqual(rows.slice(4));
  });

  it("works through every target and paces the requests it sends", async () => {
    const targets = pricedRows(134);
    let clock = 0;
    const waits: number[] = [];
    const fetched: string[] = [];
    const summary = await loadQueueMarketData(targets, {
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      fetchBook: async (row) => {
        fetched.push(row.rowId);
        clock += 50;
        return { sell: sellBook(10), buy: null };
      },
      onRow: () => {},
    });
    expect(fetched).toHaveLength(134);
    expect(summary).toEqual({ loaded: 134, failedRowIds: [], cancelled: false });
    // 400ms between request starts, less the 50ms each fetch already took.
    expect(waits).toEqual(Array.from({ length: 133 }, () => 350));
  });

  it("adds no gap when the request itself outlasted the interval", async () => {
    let clock = 0;
    const waits: number[] = [];
    await loadQueueMarketData(pricedRows(3), {
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      fetchBook: async () => {
        clock += 900;
        return { sell: sellBook(10), buy: null };
      },
      onRow: () => {},
    });
    expect(waits).toEqual([]);
  });

  it("stops between rows once cancelled", async () => {
    let cancelled = false;
    const fetched: string[] = [];
    const summary = await loadQueueMarketData(pricedRows(10), {
      minIntervalMs: 0,
      isCancelled: () => cancelled,
      fetchBook: async (row) => {
        fetched.push(row.rowId);
        if (fetched.length === 3) cancelled = true;
        return { sell: sellBook(10), buy: null };
      },
      onRow: () => {},
    });
    expect(fetched).toEqual(["r0", "r1", "r2"]);
    expect(summary.cancelled).toBe(true);
    expect(summary.loaded).toBe(3);
  });

  it("stops before the next fetch when cancelled during the pacing gap", async () => {
    let cancelled = false;
    const fetched: string[] = [];
    const summary = await loadQueueMarketData(pricedRows(2), {
      now: () => 0,
      sleep: async () => {
        cancelled = true;
      },
      isCancelled: () => cancelled,
      fetchBook: async (row) => {
        fetched.push(row.rowId);
        return { sell: sellBook(10), buy: null };
      },
      onRow: () => {},
    });
    expect(fetched).toEqual(["r0"]);
    expect(summary).toEqual({ loaded: 1, failedRowIds: [], cancelled: true });
  });

  it("discards an in-flight book when the modal closes", async () => {
    let closed = false;
    const rows = pricedRows(2);
    const book = { sell: sellBook(10), buy: null };
    let resolveBook!: (value: typeof book) => void;
    const fetchBook = vi
      .fn(async () => book)
      .mockImplementationOnce(
        () =>
          new Promise<typeof book>((resolve) => {
            resolveBook = resolve;
          }),
      );
    const onRow = vi.fn();
    const loading = loadQueueMarketData(rows, {
      now: () => 0,
      sleep: async () => {},
      isClosed: () => closed,
      fetchBook,
      onRow,
    });

    expect(fetchBook).toHaveBeenCalledWith(rows[0]);
    closed = true;
    resolveBook(book);

    expect(await loading).toEqual({ loaded: 0, failedRowIds: [], cancelled: true });
    expect(fetchBook).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
  });

  it("delivers an in-flight book when Stop is requested", async () => {
    let cancelled = false;
    const rows = pricedRows(2);
    const book = { sell: sellBook(10), buy: null };
    let resolveBook!: (value: typeof book) => void;
    const fetchBook = vi
      .fn(async () => book)
      .mockImplementationOnce(
        () =>
          new Promise<typeof book>((resolve) => {
            resolveBook = resolve;
          }),
      );
    const onRow = vi.fn();
    const loading = loadQueueMarketData(rows, {
      now: () => 0,
      sleep: async () => {},
      isCancelled: () => cancelled,
      fetchBook,
      onRow,
    });

    expect(fetchBook).toHaveBeenCalledWith(rows[0]);
    cancelled = true;
    resolveBook(book);

    expect(await loading).toEqual({ loaded: 1, failedRowIds: [], cancelled: true });
    expect(fetchBook).toHaveBeenCalledTimes(1);
    expect(onRow).toHaveBeenCalledTimes(1);
    expect(onRow).toHaveBeenCalledWith(rows[0], book);
  });

  it("records rows whose fetch returned no book and still advances progress", async () => {
    const progress: string[] = [];
    const summary = await loadQueueMarketData(pricedRows(4), {
      minIntervalMs: 0,
      fetchBook: async (row) =>
        row.rowId === "r1" || row.rowId === "r3" ? null : { sell: sellBook(10), buy: null },
      onRow: (row) => progress.push(row.rowId),
    });
    expect(progress).toEqual(["r0", "r1", "r2", "r3"]);
    expect(summary.failedRowIds).toEqual(["r1", "r3"]);
    expect(summary.loaded).toBe(2);
  });
});
