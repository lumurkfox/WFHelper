import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCoalescedTask } from "../../services/coalescedTask";

const timing = { delayMs: 100, maxWaitMs: 250 };

describe("createCoalescedTask", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("runs once after the last request with distinct reasons", () => {
    const run = vi.fn();
    const task = createCoalescedTask(run, timing);

    task.request("DE public export");
    vi.advanceTimersByTime(50);
    task.request("WFCD feed");
    task.request("DE public export");
    vi.advanceTimersByTime(99);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledExactlyOnceWith(["DE public export", "WFCD feed"]);
    vi.advanceTimersByTime(timing.maxWaitMs);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs at maxWaitMs even when repeated requests keep restarting the delay", () => {
    const run = vi.fn();
    const task = createCoalescedTask(run, timing);

    task.request("first");
    for (let repeat = 0; repeat < 3; repeat++) {
      vi.advanceTimersByTime(80);
      task.request("repeat");
    }
    vi.advanceTimersByTime(9);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledExactlyOnceWith(["first", "repeat"]);
    vi.advanceTimersByTime(timing.delayMs);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("cancels both timers and drops pending reasons", () => {
    const run = vi.fn();
    const task = createCoalescedTask(run, timing);

    task.request("cancelled");
    task.cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(timing.maxWaitMs);
    expect(run).not.toHaveBeenCalled();

    task.request("new");
    vi.advanceTimersByTime(timing.delayMs);
    expect(run).toHaveBeenCalledExactlyOnceWith(["new"]);
  });

  it("postpones while busy and coalesces requests until the next idle check", () => {
    const run = vi.fn();
    const isBusy = vi.fn(() => true);
    const task = createCoalescedTask(run, { ...timing, isBusy, maxBusyWaitMs: 1000 });

    task.request("first");
    vi.advanceTimersByTime(200);
    expect(isBusy).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);
    task.request("second");
    isBusy.mockReturnValue(false);
    vi.advanceTimersByTime(49);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledExactlyOnceWith(["first", "second"]);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs at maxBusyWaitMs after becoming due at maxWaitMs", () => {
    const run = vi.fn();
    const task = createCoalescedTask(run, {
      ...timing,
      isBusy: () => true,
      maxBusyWaitMs: 275,
    });

    task.request("first");
    for (let repeat = 0; repeat < 3; repeat++) {
      vi.advanceTimersByTime(80);
      task.request("repeat");
    }
    vi.advanceTimersByTime(284);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledExactlyOnceWith(["first", "repeat"]);
  });

  it("cancels a busy postponement and gives the next request its own wait", () => {
    const run = vi.fn();
    const isBusy = vi.fn(() => true);
    const task = createCoalescedTask(run, { ...timing, isBusy, maxBusyWaitMs: 500 });

    task.request("cancelled");
    vi.advanceTimersByTime(400);
    expect(run).not.toHaveBeenCalled();
    task.cancel();
    expect(vi.getTimerCount()).toBe(0);

    task.request("new");
    vi.advanceTimersByTime(200);
    expect(run).not.toHaveBeenCalled();
    isBusy.mockReturnValue(false);
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledExactlyOnceWith(["new"]);
  });

  it("accepts another request after a throwing run", () => {
    const error = new Error("rebuild failed");
    const run = vi.fn().mockImplementationOnce(() => {
      throw error;
    });
    const task = createCoalescedTask(run, timing);

    task.request("first");
    expect(() => vi.advanceTimersByTime(timing.delayMs)).toThrow(error);

    task.request("second");
    vi.advanceTimersByTime(timing.delayMs);
    expect(run.mock.calls).toEqual([[["first"]], [["second"]]]);
  });

  it("schedules a new run for a request after a completed run", () => {
    const run = vi.fn();
    const task = createCoalescedTask(run, timing);

    task.request("first");
    vi.advanceTimersByTime(timing.delayMs);
    expect(run).toHaveBeenCalledExactlyOnceWith(["first"]);

    task.request("second");
    vi.advanceTimersByTime(timing.delayMs - 1);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(["second"]);
  });

  it("unrefs the delay and max wait timers", () => {
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    const task = createCoalescedTask(vi.fn(), timing);

    task.request("first");

    expect(setTimer.mock.results.map(({ value }) => value.hasRef())).toEqual([false, false]);
  });
});
