import { get } from "svelte/store";
import { describe, expect, it } from "vitest";

import type {
  WorkbenchRowProgress,
  WorkbenchRunProgress,
} from "../../../../config/shared/tradeWorkbenchTypes.js";
import { tr } from "../../../../src/lib/i18n.js";
import type { WorkbenchQueueRow } from "../../../../src/lib/tradeWorkbench/queueModel.js";
import {
  activeRunRows,
  applyFrozenOrder,
  attentionSnapshot,
  hasStaleSuggestion,
  queueRowStatusText,
  rowNeedsAttention,
  rowStatus,
  sortQueueRowIds,
  type QueueRowStatus,
  type QueueSort,
  type QueueSortKey,
} from "../../../../src/lib/tradeWorkbench/queueTable.js";

const t = get(tr);
const ctx = {
  salesFloorPercent: 60,
  ordersReady: true,
  checkingPriceIds: new Set(["checking"]),
};
const defaultSort: QueueSort = { key: "default", direction: "asc" };
const order = { id: "order", platinum: 59, quantity: 1, perTrade: 1 };

function verdict(safe: number, total = 5) {
  return { total, reserved: total - safe, safe, reservations: [] };
}

function row(rowId: string, overrides: Partial<WorkbenchQueueRow> = {}): WorkbenchQueueRow {
  return {
    rowId,
    itemName: rowId,
    item: {
      name: rowId,
      internalName: rowId,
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
    },
    slug: rowId,
    rank: null,
    subtype: null,
    verdict: verdict(3),
    quantity: 1,
    quantityEdited: false,
    overrideAcknowledged: false,
    overrideAcknowledgedAt: null,
    selected: true,
    existingOrder: null,
    market: null,
    sellBook: null,
    salesMedian48h: null,
    salesFloorAcknowledgedPrice: null,
    suggestion: null,
    manualPrice: 61,
    ...overrides,
  };
}

const held = row("held", {
  manualPrice: null,
  salesMedian48h: 100,
  suggestion: {
    strategyId: "match-cheapest",
    price: 50,
    confidence: 0.5,
    inputs: { cheapest: 50, listingsConsidered: 1 },
  },
});
const fullyProtected = row("reserved", { verdict: verdict(0), quantity: 0 });
const zeroQuantity = row("zero-qty", { quantity: 0 });
const needsOk = row("needs-ok", { quantity: 4 });
const missing = row("missing", { manualPrice: null });
const checking = row("checking", { manualPrice: null });
const unticked = row("unticked", { selected: false, manualPrice: null });
const suggestedUpdate = row("suggested-update", {
  existingOrder: order,
  manualPrice: null,
  suggestion: held.suggestion,
});
const staleContext = { ...ctx, pricesStale: true };

describe("hasStaleSuggestion", () => {
  it("marks only a visible suggestion while pricing is blocked", () => {
    expect(hasStaleSuggestion(held, true)).toBe(true);
    expect(hasStaleSuggestion(held, false)).toBe(false);
    expect(hasStaleSuggestion({ ...held, manualPrice: 50 }, true)).toBe(false);
    expect(hasStaleSuggestion({ ...missing, existingOrder: order }, true)).toBe(false);
    expect(hasStaleSuggestion(missing, true)).toBe(false);
  });
});

describe("rowNeedsAttention", () => {
  it("counts only ticked problems and waits for price checks", () => {
    const rows = [
      held,
      fullyProtected,
      zeroQuantity,
      needsOk,
      missing,
      checking,
      unticked,
      row("ready"),
    ];
    expect(rows.filter((r) => rowNeedsAttention(r, ctx))).toEqual([held, needsOk, missing]);
    for (const r of rows) expect(rowNeedsAttention({ ...r, selected: false }, ctx)).toBe(false);
    expect(rowNeedsAttention({ ...checking, quantity: 4 }, ctx)).toBe(true);
    expect(rowNeedsAttention({ ...missing, quantity: 0 }, ctx)).toBe(false);
    expect(rowNeedsAttention({ ...held, quantity: 0 }, ctx)).toBe(false);
  });

  it("respects the floor and both acknowledgements", () => {
    expect(rowNeedsAttention(held, { ...ctx, salesFloorPercent: 50 })).toBe(false);
    expect(rowNeedsAttention({ ...held, salesFloorAcknowledgedPrice: 50 }, ctx)).toBe(false);
    expect(rowNeedsAttention({ ...needsOk, overrideAcknowledged: true }, ctx)).toBe(false);
  });
});

describe("attentionSnapshot", () => {
  it("keeps a resolved row in the snapshot with its current status", () => {
    const rows = [missing];
    const snapshot = attentionSnapshot(rows, ctx);
    const resolved = { ...missing, manualPrice: 61 };
    rows[0] = resolved;

    expect(rows.filter((r) => snapshot.has(r.rowId))).toEqual([resolved]);
    expect(rowStatus(resolved, ctx)).toEqual({ kind: "new", price: 61 });
    expect(rowNeedsAttention(resolved, ctx)).toBe(false);
  });

  it("adds a newly flagged row only when the snapshot is refreshed", () => {
    const ready = row("ready");
    const rows = [needsOk, ready];
    const snapshot = attentionSnapshot(rows, ctx);
    rows[1] = { ...ready, manualPrice: null };

    expect(snapshot).toEqual(new Set([needsOk.rowId]));
    expect(attentionSnapshot(rows, ctx)).toEqual(new Set([needsOk.rowId, ready.rowId]));
  });
});

describe("sortQueueRowIds", () => {
  it("groups problems before descending prices, preserving ties and leaving nulls last", () => {
    const rows = [
      checking,
      row("b"),
      needsOk,
      unticked,
      row("high", { manualPrice: 100 }),
      missing,
      row("a"),
      held,
      { ...missing, rowId: "both", quantity: 4 },
    ];
    expect(sortQueueRowIds(rows, defaultSort, ctx)).toEqual([
      "held",
      "missing",
      "both",
      "needs-ok",
      "high",
      "b",
      "a",
      "checking",
      "unticked",
    ]);
  });

  it("sorts statuses in priority order", () => {
    const rows = [
      unticked,
      checking,
      held,
      needsOk,
      missing,
      fullyProtected,
      zeroQuantity,
      row("unchanged", { existingOrder: order, manualPrice: null }),
      row("update", { existingOrder: order }),
      row("new"),
    ];
    expect(sortQueueRowIds([...rows].reverse(), { key: "status", direction: "asc" }, ctx)).toEqual(
      rows.map((r) => r.rowId),
    );
  });

  it("sorts stale suggestions immediately after rows with no price", () => {
    const rows = [fullyProtected, suggestedUpdate, missing];
    expect(sortQueueRowIds(rows, { key: "status", direction: "asc" }, staleContext)).toEqual([
      missing.rowId,
      suggestedUpdate.rowId,
      fullyProtected.rowId,
    ]);
  });

  const market = { lowestSell: 10, highestBuy: null, activeSellers: 1, spread: null };
  const a = row("a", {
    item: { ...row("a").item, displayName: "Zeta" },
    market,
    salesMedian48h: 20,
    verdict: verdict(4),
    manualPrice: null,
    existingOrder: order,
  });
  const b = row("b", {
    market: { ...market, lowestSell: 15 },
    salesMedian48h: 10,
    quantity: 2,
    verdict: verdict(3, 6),
  });
  const cases: [QueueSortKey, string, string][] = [
    ["item", "b", "a"],
    ["have", "a", "b"],
    ["quantity", "a", "b"],
    ["lowest", "a", "b"],
    ["median", "b", "a"],
    ["price", "a", "b"],
    ["status", "a", "b"],
  ];
  it.each(cases)("sorts %s both ways and keeps ties stable", (key, first, last) => {
    const rows = [a, b, { ...a, rowId: "copy" }];
    const ids = (id: string) => (id === "a" ? ["a", "copy"] : ["b"]);
    expect(sortQueueRowIds(rows, { key, direction: "asc" }, ctx)).toEqual([
      ...ids(first),
      ...ids(last),
    ]);
    expect(sortQueueRowIds(rows, { key, direction: "desc" }, ctx)).toEqual([
      ...ids(last),
      ...ids(first),
    ]);
  });

  it.each(["lowest", "median", "price"] as const)("always puts missing %s last", (key) => {
    for (const direction of ["asc", "desc"] as const) {
      expect(sortQueueRowIds([missing, a], { key, direction }, ctx)).toEqual(["a", "missing"]);
    }
  });
});

describe("applyFrozenOrder", () => {
  it("keeps newly visible rows in sort position when the filter widens", () => {
    const low = row("low", { manualPrice: 10 });
    const middle = row("middle", { manualPrice: 20 });
    const high = row("high", { manualPrice: 30 });
    const rows = [high, low, middle];
    const ids = sortQueueRowIds(rows, { key: "price", direction: "asc" }, ctx);

    expect(applyFrozenOrder([high, low], ids)).toEqual([low, high]);
    expect(applyFrozenOrder(rows, ids)).toEqual([low, middle, high]);
  });

  it("uses current objects without re-sorting edits, skips removals and appends additions", () => {
    const a = row("a", { manualPrice: 10 });
    const b = row("b");
    const ids = sortQueueRowIds([a, missing, b], defaultSort, ctx);
    const edited = { ...a, manualPrice: 80 };
    expect(sortQueueRowIds([edited, b], defaultSort, ctx)).toEqual(["a", "b"]);
    const rows = applyFrozenOrder([row("z"), edited, row("c"), b], ids);
    expect(rows.map((r) => r.rowId)).toEqual(["b", "a", "z", "c"]);
    expect(rows[1]).toBe(edited);
  });
});

describe("activeRunRows", () => {
  const run: WorkbenchRunProgress = {
    planId: "plan",
    startedAt: 1,
    rows: [
      { rowId: "r0", itemName: "First item", status: "done" },
      { rowId: "r1", itemName: "Second item", status: "in-flight" },
    ],
  };

  it("keeps only completed results if a run stops mid-order", () => {
    expect(activeRunRows(undefined, true)).toEqual(new Map());
    expect(activeRunRows(null, true)).toEqual(new Map());
    expect(activeRunRows(run, false)).toEqual(
      new Map([
        ["r0", run.rows[0]],
        ["r1", run.rows[1]],
      ]),
    );
    expect([...activeRunRows({ ...run, finishedAt: 2 }, true).keys()]).toEqual(["r0"]);
  });

  it.each([
    ["failed", "failed"],
    ["blocked", "not-sent"],
  ] as const)("keeps %s visible until dismissal", (status, kind) => {
    const progress: WorkbenchRowProgress = {
      ...run.rows[1],
      status,
      errorCode: "network",
    };
    const finished = { ...run, finishedAt: 2, rows: [progress] };
    const queued = row(progress.rowId, { itemName: progress.itemName });
    expect(rowStatus(queued, { ...ctx, runRows: activeRunRows(finished, true) })).toEqual({
      kind,
      progress,
    });
    expect(rowStatus(queued, { ...ctx, runRows: activeRunRows(finished, false) })).toEqual({
      kind: "new",
      price: 61,
    });
  });

  it("shows placed only on the matching unticked row after completion", () => {
    const result = run.rows[0];
    const queued = row(result.rowId, { itemName: result.itemName, selected: false });
    const running = { ...run, rows: [result, run.rows[1]] };
    const finished = { ...running, finishedAt: 2 };
    const shown = { ...ctx, runRows: activeRunRows(finished, true) };
    const ticked = { ...queued, selected: true };
    expect(rowStatus(ticked, { ...ctx, runRows: activeRunRows(running, false) })).toEqual({
      kind: "placed",
    });
    expect(rowStatus(queued, shown)).toEqual({ kind: "placed" });
    expect(rowStatus(ticked, shown)).toEqual({ kind: "new", price: 61 });
    expect(rowStatus({ ...queued, itemName: "Replacement" }, shown)).toEqual({ kind: "unticked" });
    expect(rowStatus(queued, { ...ctx, runRows: activeRunRows(finished, false) })).toEqual({
      kind: "unticked",
    });
  });

  it("keeps a matching ticked row cancelled until results are dismissed", () => {
    const result = { ...run.rows[0], status: "cancelled" as const };
    const queued = row(result.rowId, { itemName: result.itemName, selected: true });
    const finished = { ...run, finishedAt: 2, rows: [result] };
    const shown = { ...ctx, runRows: activeRunRows(finished, true) };

    expect(rowStatus(queued, shown)).toEqual({ kind: "cancelled" });
    expect(rowStatus({ ...queued, selected: false }, shown)).toEqual({ kind: "cancelled" });
    expect(rowStatus({ ...queued, itemName: "Replacement" }, shown)).toEqual({
      kind: "new",
      price: 61,
    });
    expect(rowStatus(queued, { ...ctx, runRows: activeRunRows(finished, false) })).toEqual({
      kind: "new",
      price: 61,
    });
  });
});

describe("rowStatus and queueRowStatusText", () => {
  it("marks stale suggestions while preserving manual prices and existing-order fallbacks", () => {
    expect(rowStatus(suggestedUpdate, ctx)).toEqual({ kind: "update", from: 59, to: 50 });
    const stale = rowStatus(suggestedUpdate, staleContext);
    expect(stale).toEqual({ kind: "stale" });
    expect(queueRowStatusText(stale, t)).toBe("Not updated");
    expect(rowStatus(held, staleContext)).toEqual({ kind: "stale" });
    expect(rowStatus({ ...suggestedUpdate, selected: false }, staleContext)).toEqual({
      kind: "stale",
    });
    expect(rowStatus({ ...suggestedUpdate, manualPrice: 61 }, staleContext)).toEqual({
      kind: "update",
      from: 59,
      to: 61,
    });
    expect(rowStatus({ ...missing, existingOrder: order }, staleContext)).toEqual({
      kind: "unchanged",
    });
  });

  const cases: [WorkbenchQueueRow, QueueRowStatus, string][] = [
    [checking, { kind: "checking" }, "Checking price..."],
    [held, { kind: "held" }, "Held"],
    [{ ...held, salesFloorAcknowledgedPrice: 50 }, { kind: "new", price: 50 }, "New at 50p"],
    [{ ...needsOk, manualPrice: null }, { kind: "needs-ok" }, "Needs your OK"],
    [missing, { kind: "no-price" }, "No price"],
    [fullyProtected, { kind: "protected" }, "All protected"],
    [zeroQuantity, { kind: "zero-qty" }, "Qty 0, not listed"],
    [{ ...zeroQuantity, manualPrice: null }, { kind: "no-price" }, "No price"],
    [{ ...missing, existingOrder: order }, { kind: "unchanged" }, "Listed, no change"],
    [
      row("edit", { existingOrder: order }),
      { kind: "update", from: 59, to: 61 },
      "Update 59p → 61p",
    ],
    [
      row("both", { existingOrder: order, quantity: 2 }),
      { kind: "update", from: 59, to: 61, quantity: { from: 1, to: 2 } },
      "Update 59p → 61p · qty 1 → 2",
    ],
    [
      row("quantity", { existingOrder: order, manualPrice: null, quantity: 2 }),
      { kind: "update", from: 59, to: 59, quantity: { from: 1, to: 2 } },
      "Update qty 1 → 2",
    ],
    [
      row("quantity-only decrease", {
        existingOrder: { ...order, quantity: 4 },
        manualPrice: null,
        quantity: 2,
      }),
      { kind: "update", from: 59, to: 59, quantity: { from: 4, to: 2 } },
      "Update qty 4 → 2",
    ],
    [
      row("decrease", { existingOrder: { ...order, quantity: 4 }, quantity: 2 }),
      { kind: "update", from: 59, to: 61, quantity: { from: 4, to: 2 } },
      "Update 59p → 61p · qty 4 → 2",
    ],
    [row("new"), { kind: "new", price: 61 }, "New at 61p"],
    [unticked, { kind: "unticked" }, "Not ticked"],
  ];
  for (const [r, expected, label] of cases) {
    it(`shows ${label} for ${r.rowId}`, () => {
      const status = rowStatus(r, ctx);
      expect(status).toEqual(expected);
      expect(queueRowStatusText(status, t)).toBe(label);
    });
  }

  it("shows the existing price while orders are not ready and price and quantity match", () => {
    const status = rowStatus({ ...missing, existingOrder: order }, { ...ctx, ordersReady: false });
    expect(status).toEqual({ kind: "update", from: 59, to: 59 });
    expect(queueRowStatusText(status, t)).toBe("listed at 59p");
  });

  const runs: [WorkbenchRowProgress["status"], QueueRowStatus, string][] = [
    ["pending", { kind: "waiting" }, "Waiting"],
    ["in-flight", { kind: "placing" }, "Listing..."],
    ["done", { kind: "placed" }, "Placed"],
    ["cancelled", { kind: "cancelled" }, "Cancelled"],
  ];
  it.each(runs)(
    "prioritizes %s for the matching row and keeps errors out of labels",
    (status, expected, label) => {
      const progress = {
        rowId: checking.rowId,
        itemName: checking.itemName,
        status,
        error: "Limit reached",
      };
      const runCtx = { ...ctx, runRows: new Map([[progress.rowId, progress]]) };
      expect(rowStatus(checking, runCtx)).toEqual(expected);
      expect(rowStatus({ ...checking, selected: false }, runCtx)).toEqual(expected);
      expect(rowStatus(held, runCtx)).toEqual({ kind: "held" });
      expect(queueRowStatusText(expected, t)).toBe(label);
    },
  );

  it.each([
    ["failed", "failed", "Failed"],
    ["blocked", "not-sent", "Not sent"],
  ] as const)("shows a short label for %s status", (status, kind, label) => {
    const progress: WorkbenchRowProgress = {
      rowId: suggestedUpdate.rowId,
      itemName: suggestedUpdate.itemName,
      status,
      error: "server detail",
      errorCode: "rejected",
    };
    const runRows = new Map([[progress.rowId, progress]]);
    const result = rowStatus(suggestedUpdate, { ...staleContext, runRows });
    expect(result).toEqual({ kind, progress });
    expect(queueRowStatusText(result, t)).toBe(label);
  });

  it("ignores progress for a different item with the same row ID", () => {
    const queued = row("r0", { itemName: "New item" });
    const progress: WorkbenchRowProgress = {
      rowId: queued.rowId,
      itemName: "Previous item",
      status: "done",
    };
    const runRows = new Map([[progress.rowId, progress]]);

    expect(rowStatus(queued, { ...ctx, runRows })).toEqual({ kind: "new", price: 61 });
  });

  it("switches from placed to update when re-ticked after a run", () => {
    const queued = row("r0", { existingOrder: order });
    const runRows = activeRunRows(
      {
        planId: "plan",
        startedAt: 1,
        finishedAt: 2,
        rows: [{ rowId: queued.rowId, itemName: queued.itemName, status: "done" }],
      },
      true,
    );

    expect(rowStatus({ ...queued, selected: false }, { ...ctx, runRows })).toEqual({
      kind: "placed",
    });
    expect(rowStatus(queued, { ...ctx, runRows })).toEqual({ kind: "update", from: 59, to: 61 });
  });
});
