import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApplyGeneration,
  createDebouncedRunner,
  resolvePostMarketLoadAction,
} from "../../../../src/lib/tradeWorkbench/liveApply.js";

describe("resolvePostMarketLoadAction", () => {
  const input = {
    strategyId: "median-48h",
    cancelled: false,
    closed: false,
    inputsValid: true,
  } as const;

  it.each(["median-48h", "median-90d"] as const)(
    "re-prices all rows with a book when a %s load is stopped",
    (strategyId) => {
      expect(resolvePostMarketLoadAction({ ...input, strategyId, cancelled: true })).toBe(
        "apply-live",
      );
    },
  );

  it("does nothing when the modal has closed", () => {
    expect(resolvePostMarketLoadAction({ ...input, closed: true, cancelled: true })).toBe("none");
  });

  it("applies pricing to the load targets when a median load completes", () => {
    expect(resolvePostMarketLoadAction(input)).toBe("apply-targets");
  });

  it.each([false, true])(
    "loads sales medians for a non-median strategy (cancelled: %s)",
    (cancelled) => {
      expect(
        resolvePostMarketLoadAction({ ...input, strategyId: "match-cheapest", cancelled }),
      ).toBe("load-sales-medians");
    },
  );

  it("loads sales medians when pricing inputs are invalid", () => {
    expect(resolvePostMarketLoadAction({ ...input, inputsValid: false })).toBe(
      "load-sales-medians",
    );
  });
});

describe("createApplyGeneration", () => {
  it("cancels the previous apply when a new one starts", () => {
    const generation = createApplyGeneration();
    const first = generation.start();
    expect(first()).toBe(false);

    const second = generation.start();
    expect(first()).toBe(true);
    expect(second()).toBe(false);
  });

  it("supersedes the current snapshot when a new apply starts", () => {
    const generation = createApplyGeneration();
    const isSuperseded = generation.current();
    expect(isSuperseded()).toBe(false);

    generation.start();
    expect(isSuperseded()).toBe(true);
  });

  it("keeps an earlier apply active when taking a current snapshot", () => {
    const generation = createApplyGeneration();
    const isApplySuperseded = generation.start();
    const isSnapshotSuperseded = generation.current();

    expect(isApplySuperseded()).toBe(false);
    expect(isSnapshotSuperseded()).toBe(false);
  });
});

describe("createDebouncedRunner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs once 300 ms after the last of three schedules", () => {
    const run = vi.fn();
    const runner = createDebouncedRunner(run);
    runner.schedule();
    vi.advanceTimersByTime(100);
    runner.schedule();
    vi.advanceTimersByTime(100);
    runner.schedule();
    vi.advanceTimersByTime(299);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(runner.isPending()).toBe(false);
  });

  it("cancels without running", () => {
    const run = vi.fn();
    const runner = createDebouncedRunner(run);
    runner.schedule();
    runner.cancel();
    expect(runner.isPending()).toBe(false);
    vi.advanceTimersByTime(300);
    expect(run).not.toHaveBeenCalled();
  });

  it("reports each pending transition once and clears pending before running", () => {
    const events: (boolean | string)[] = [];
    const runner = createDebouncedRunner(() => events.push("run"), {
      delayMs: 50,
      onPendingChange: (pending) => events.push(pending),
    });
    expect(runner.isPending()).toBe(false);
    runner.schedule();
    runner.schedule();
    expect(runner.isPending()).toBe(true);
    vi.advanceTimersByTime(50);
    runner.schedule();
    runner.cancel();
    runner.cancel();
    expect(events).toEqual([true, false, "run", true, false]);
  });

  it("flushes pending work immediately and only once", () => {
    const run = vi.fn();
    const runner = createDebouncedRunner(run);
    runner.schedule();
    runner.flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(runner.isPending()).toBe(false);
    runner.flush();
    vi.advanceTimersByTime(300);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
