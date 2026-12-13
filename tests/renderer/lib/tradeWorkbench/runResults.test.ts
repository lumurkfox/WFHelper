import { get } from "svelte/store";
import { describe, expect, it } from "vitest";

import { tr } from "../../../../src/lib/i18n.js";
import {
  runErrorText,
  stateAfterStart,
  summarizeRun,
  untickPlacedRows,
} from "../../../../src/lib/tradeWorkbench/runResults.js";
import type {
  WorkbenchRowProgress,
  WorkbenchRunProgress,
  WorkbenchState,
} from "../../../../config/shared/tradeWorkbenchTypes.js";

const statuses: WorkbenchRowProgress["status"][] = [
  "done",
  "failed",
  "blocked",
  "cancelled",
  "pending",
  "in-flight",
];
const run: WorkbenchRunProgress = {
  planId: "plan",
  startedAt: 1,
  rows: statuses.map((status) => ({ rowId: status, itemName: status, status })),
};

describe("runErrorText", () => {
  const row: WorkbenchRowProgress = {
    rowId: "id",
    itemName: "Bronco Prime Receiver",
    status: "failed",
    error: 'No warframe.market item for "bronco_prime_receiver"',
  };

  it("uses the item name instead of the catalog slug", () => {
    expect(runErrorText({ ...row, errorCode: "unknown-item" }, get(tr))).toBe(
      "Bronco Prime Receiver isn't on warframe.market, so it can't be listed here.",
    );
  });

  it("explains why a blocked row was not sent while preserving a specific error", () => {
    const blocked = { rowId: row.rowId, itemName: row.itemName, status: "blocked" } as const;
    expect(runErrorText(blocked, get(tr))).toBe(
      "Not sent: the run stopped before Bronco Prime Receiver.",
    );
    expect(runErrorText({ ...blocked, errorCode: "rejected" }, get(tr))).toBe(
      "warframe.market didn't accept the order for Bronco Prime Receiver.",
    );
  });

  it.each([undefined, "journal", "other"] as const)("hides raw details for %s", (errorCode) => {
    expect(runErrorText(errorCode ? { ...row, errorCode } : row, get(tr))).toBe(
      "Something went wrong listing Bronco Prime Receiver.",
    );
  });
});

describe("stateAfterStart", () => {
  const startState: WorkbenchState = {
    phase: "running",
    reviewRequired: false,
    journalError: null,
    unsettledCount: 0,
    run,
  };
  const startReply = { started: true, state: startState };

  it("keeps a finished push for the same plan that arrived before the reply", () => {
    const finished: WorkbenchState = {
      ...startState,
      phase: "idle",
      run: { ...run, finishedAt: 2 },
    };
    expect(stateAfterStart(finished, startReply)).toBe(finished);
  });

  it("adopts the start reply when it arrives before the first run push", () => {
    const idle: WorkbenchState = { ...startState, phase: "idle", run: null };
    expect(stateAfterStart(idle, startReply)).toBe(startState);
  });

  it("adopts a not-started reply even when it carries the same plan", () => {
    const cancelling: WorkbenchState = { ...startState, phase: "cancelling" };
    expect(stateAfterStart(startState, { started: false, state: cancelling })).toBe(cancelling);
  });

  it("adopts the start reply when the current run belongs to a different plan", () => {
    const otherPlan: WorkbenchState = { ...startState, run: { ...run, planId: "other-plan" } };
    expect(stateAfterStart(otherPlan, startReply)).toBe(startState);
  });
});

describe("untickPlacedRows", () => {
  it("unticks only placed rows and preserves every other row for retry", () => {
    const rows = ["outside", ...statuses].map((rowId) => ({
      rowId,
      selected: true,
      quantity: 3,
      manualPrice: 17,
    }));
    const next = untickPlacedRows(rows, run.rows);
    expect(next[1]).toEqual({ ...rows[1], selected: false });
    expect(rows[1].selected).toBe(true);
    rows.forEach((row, index) => {
      if (row.rowId === "done") return;
      expect(next[index]).toBe(row);
      expect(row).toMatchObject({ selected: true, quantity: 3, manualPrice: 17 });
    });
    expect(untickPlacedRows(next, run.rows)).toBe(next);
    expect(untickPlacedRows(rows, [])).toBe(rows);
  });
});

describe("summarizeRun", () => {
  it("counts blocked separately from failed and in-flight as pending", () => {
    expect(summarizeRun(run)).toStrictEqual({
      placed: 1,
      failed: 1,
      notSent: 1,
      cancelled: 1,
      pending: 2,
      total: 6,
      finished: false,
      stopReason: undefined,
    });
  });

  it("reports completion from the finish timestamp and preserves the stop reason", () => {
    expect(summarizeRun({ ...run, finishedAt: 2, stopReason: "order-limit" })).toMatchObject({
      finished: true,
      stopReason: "order-limit",
    });
  });
});
