import type {
  WorkbenchExecuteResult,
  WorkbenchRowProgress,
  WorkbenchRunProgress,
  WorkbenchState,
} from "../../../config/shared/tradeWorkbenchTypes.js";
import type { Translator } from "../i18n.js";
import type { WorkbenchQueueRow } from "./queueModel.js";

export function runErrorText(row: WorkbenchRowProgress, t: Translator): string {
  if (row.status === "blocked" && row.errorCode == null) {
    return t("workbench.runError.not-sent", { item: row.itemName });
  }
  const code = row.errorCode === "journal" ? "other" : (row.errorCode ?? "other");
  return t(`workbench.runError.${code}`, { item: row.itemName });
}

export function stateAfterStart(
  current: WorkbenchState | null,
  reply: Pick<WorkbenchExecuteResult, "started" | "state">,
): WorkbenchState {
  if (reply.started && current?.run && current.run.planId === reply.state.run?.planId) {
    return current;
  }
  return reply.state;
}

export function untickPlacedRows<T extends Pick<WorkbenchQueueRow, "rowId" | "selected">>(
  rows: T[],
  runRows: readonly WorkbenchRowProgress[],
): T[] {
  const placed = new Set(runRows.filter((row) => row.status === "done").map((row) => row.rowId));
  if (!rows.some((row) => row.selected && placed.has(row.rowId))) return rows;
  return rows.map((row) =>
    row.selected && placed.has(row.rowId) ? { ...row, selected: false } : row,
  );
}

export function summarizeRun(run: WorkbenchRunProgress) {
  const counts = { placed: 0, failed: 0, notSent: 0, cancelled: 0, pending: 0 };
  for (const { status } of run.rows) {
    switch (status) {
      case "done":
        counts.placed++;
        break;
      case "failed":
        counts.failed++;
        break;
      case "blocked":
        counts.notSent++;
        break;
      case "cancelled":
        counts.cancelled++;
        break;
      case "pending":
      case "in-flight":
        counts.pending++;
        break;
    }
  }
  return {
    ...counts,
    total: run.rows.length,
    finished: run.finishedAt != null,
    stopReason: run.stopReason,
  };
}
