import type {
  WorkbenchRowProgress,
  WorkbenchRunProgress,
} from "../../../config/shared/tradeWorkbenchTypes.js";
import type { Translator } from "../i18n.js";
import {
  effectivePrice,
  rowHeldBySalesFloor,
  rowListedUnchanged,
  rowNeedsOverride,
  type WorkbenchQueueRow,
} from "./queueModel.js";

type RunRow = WorkbenchRowProgress & { untickedOnly?: boolean };
export type RunRows = ReadonlyMap<string, RunRow>;

interface QueueTableContext {
  salesFloorPercent: number;
  ordersReady: boolean;
  checkingPriceIds: ReadonlySet<string>;
  pricesStale?: boolean;
  runRows?: RunRows;
}

export type QueueSortKey =
  | "default"
  | "item"
  | "have"
  | "quantity"
  | "lowest"
  | "median"
  | "price"
  | "status";

export interface QueueSort {
  key: QueueSortKey;
  direction: "asc" | "desc";
}

export function hasStaleSuggestion(row: WorkbenchQueueRow, pricesStale: boolean): boolean {
  return pricesStale && row.manualPrice == null && row.suggestion?.price != null;
}

export type QueueRowStatus =
  | { kind: "waiting" }
  | { kind: "placing" }
  | { kind: "placed" }
  | { kind: "failed"; progress: WorkbenchRowProgress }
  | { kind: "not-sent"; progress: WorkbenchRowProgress }
  | { kind: "cancelled" }
  | { kind: "unticked" }
  | { kind: "checking" }
  | { kind: "held" }
  | { kind: "needs-ok" }
  | { kind: "no-price" }
  | { kind: "stale" }
  | { kind: "protected" }
  | { kind: "zero-qty" }
  | { kind: "unchanged" }
  | { kind: "update"; from: number; to: number; quantity?: { from: number; to: number } }
  | { kind: "new"; price: number };

const statusRank: Record<QueueRowStatus["kind"], number> = {
  waiting: 0,
  placing: 1,
  placed: 2,
  failed: 3,
  "not-sent": 3,
  cancelled: 4,
  unticked: 5,
  checking: 6,
  held: 7,
  "needs-ok": 8,
  "no-price": 9,
  stale: 10,
  protected: 11,
  "zero-qty": 12,
  unchanged: 13,
  update: 14,
  new: 15,
};

// Missing prices sort ahead of overrides even when the row shows the override prompt.
function attentionRank(row: WorkbenchQueueRow, ctx: QueueTableContext): number {
  if (!row.selected || !(row.quantity > 0)) return 3;
  if (rowHeldBySalesFloor(row, ctx.salesFloorPercent)) return 0;
  if (effectivePrice(row) == null && !ctx.checkingPriceIds.has(row.rowId)) return 1;
  return rowNeedsOverride(row) && !row.overrideAcknowledged ? 2 : 3;
}

export function rowNeedsAttention(row: WorkbenchQueueRow, ctx: QueueTableContext): boolean {
  return attentionRank(row, ctx) < 3;
}

export function attentionSnapshot(
  rows: readonly WorkbenchQueueRow[],
  ctx: QueueTableContext,
): Set<string> {
  return new Set(rows.filter((row) => rowNeedsAttention(row, ctx)).map((row) => row.rowId));
}

export function activeRunRows(
  run: WorkbenchRunProgress | null | undefined,
  showResults: boolean,
): RunRows {
  const rows = new Map<string, RunRow>();
  if (!run || (run.finishedAt != null && !showResults)) return rows;
  for (const row of run.rows) {
    if (
      run.finishedAt == null ||
      row.status === "failed" ||
      row.status === "blocked" ||
      row.status === "cancelled"
    ) {
      rows.set(row.rowId, row);
    } else if (row.status === "done") {
      rows.set(row.rowId, { ...row, untickedOnly: true });
    }
  }
  return rows;
}

export function rowStatus(row: WorkbenchQueueRow, ctx: QueueTableContext): QueueRowStatus {
  const progress = ctx.runRows?.get(row.rowId);
  if (progress?.itemName === row.itemName && !(progress.untickedOnly && row.selected)) {
    switch (progress.status) {
      case "pending":
        return { kind: "waiting" };
      case "in-flight":
        return { kind: "placing" };
      case "done":
        return { kind: "placed" };
      case "failed":
        return { kind: "failed", progress };
      case "blocked":
        return { kind: "not-sent", progress };
      case "cancelled":
        return { kind: "cancelled" };
    }
  }

  if (hasStaleSuggestion(row, ctx.pricesStale ?? false)) return { kind: "stale" };
  if (!row.selected) return { kind: "unticked" };
  if (ctx.checkingPriceIds.has(row.rowId)) return { kind: "checking" };
  if (row.quantity > 0 && rowHeldBySalesFloor(row, ctx.salesFloorPercent)) return { kind: "held" };
  if (rowNeedsOverride(row) && !row.overrideAcknowledged) return { kind: "needs-ok" };
  const price = effectivePrice(row);
  if (price == null) return { kind: "no-price" };
  if (row.quantity === 0) return { kind: row.verdict.safe === 0 ? "protected" : "zero-qty" };
  if (rowListedUnchanged(row, ctx.ordersReady)) return { kind: "unchanged" };
  const order = row.existingOrder;
  if (!order) return { kind: "new", price };
  const update: QueueRowStatus = { kind: "update", from: order.platinum, to: price };
  if (order.quantity !== row.quantity) {
    update.quantity = { from: order.quantity, to: row.quantity };
  }
  return update;
}

export function queueRowStatusText(status: QueueRowStatus, t: Translator): string {
  if (status.kind === "checking") return t("workbench.row.checkingPrice");
  if (status.kind === "unchanged") return t("workbench.row.listedUnchanged");
  if (status.kind === "new") return t("workbench.status.new", { price: status.price });
  if (status.kind === "update") {
    if (status.from === status.to) {
      return status.quantity
        ? t("workbench.status.updateQuantity", status.quantity)
        : t("workbench.row.listed", { price: status.from });
    }
    const label = t("workbench.status.update", { from: status.from, to: status.to });
    return status.quantity
      ? `${label} · ${t("workbench.row.listedQuantityChange", status.quantity)}`
      : label;
  }
  return t(`workbench.status.${status.kind}`);
}

function columnValue(row: WorkbenchQueueRow, key: QueueSortKey, ctx: QueueTableContext) {
  switch (key) {
    case "item":
      return row.item.displayName ?? row.itemName;
    case "have":
      return row.verdict.total;
    case "quantity":
      return row.quantity;
    case "lowest":
      return row.market?.lowestSell ?? null;
    case "median":
      return row.salesMedian48h;
    case "status":
      return statusRank[rowStatus(row, ctx).kind];
    case "default":
    case "price":
      return effectivePrice(row);
  }
}

export function sortQueueRowIds(
  rows: readonly WorkbenchQueueRow[],
  sort: QueueSort,
  ctx: QueueTableContext,
): string[] {
  const isDefault = sort.key === "default";
  const direction = isDefault || sort.direction === "desc" ? -1 : 1;
  const entries = rows.map((row) => ({
    id: row.rowId,
    rank: isDefault ? attentionRank(row, ctx) : 0,
    value: columnValue(row, sort.key, ctx),
  }));
  entries.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.value == null) return b.value == null ? 0 : 1;
    if (b.value == null) return -1;
    if (typeof a.value === "string" && typeof b.value === "string") {
      return direction * a.value.localeCompare(b.value);
    }
    return direction * (Number(a.value) - Number(b.value));
  });
  return entries.map((entry) => entry.id);
}

export function applyFrozenOrder(
  rows: readonly WorkbenchQueueRow[],
  orderIds: readonly string[],
): WorkbenchQueueRow[] {
  const remaining = new Map(rows.map((row) => [row.rowId, row]));
  const ordered: WorkbenchQueueRow[] = [];
  for (const id of orderIds) {
    const row = remaining.get(id);
    if (row) {
      ordered.push(row);
      remaining.delete(id);
    }
  }
  return ordered.concat([...remaining.values()]);
}
