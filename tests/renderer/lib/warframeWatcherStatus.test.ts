import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWatcherStatus } from "../../../src/lib/warframeWatcherStatus.js";

const getStatus = vi.fn<() => Promise<{ running: boolean }>>();
const restart = vi.fn<() => Promise<void>>();

function controller() {
  return createWatcherStatus({ getStatus, restart });
}

beforeEach(() => {
  vi.useFakeTimers();
  getStatus.mockReset();
  restart.mockReset();
  restart.mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

describe("watcher status line", () => {
  it("shows nothing until the main process answers", () => {
    expect(get(controller().view)).toEqual({
      running: null,
      busy: false,
      restarting: false,
      failed: false,
    });
  });

  it("reports running and not running from the heartbeat answer", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: true });
    await watcher.refresh();
    expect(get(watcher.view).running).toBe(true);
    getStatus.mockResolvedValue({ running: false });
    await watcher.refresh();
    expect(get(watcher.view).running).toBe(false);
  });

  it("goes back to unknown when the status cannot be read", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: true });
    await watcher.refresh();
    getStatus.mockRejectedValue(new Error("no api"));
    await watcher.refresh();
    expect(get(watcher.view).running).toBeNull();
  });

  it("polls quickly after a start until the first heartbeat lands", async () => {
    const watcher = controller();
    getStatus
      .mockResolvedValueOnce({ running: false })
      .mockResolvedValueOnce({ running: false })
      .mockResolvedValue({ running: true });
    const settled = watcher.settle();
    await vi.advanceTimersByTimeAsync(0);
    expect(get(watcher.view)).toMatchObject({ running: false, busy: true });
    await vi.advanceTimersByTimeAsync(1500);
    expect(get(watcher.view)).toMatchObject({ running: false, busy: true });
    await vi.advanceTimersByTimeAsync(1500);
    await settled;
    expect(get(watcher.view)).toMatchObject({ running: true, busy: false });
    expect(getStatus).toHaveBeenCalledTimes(3);
  });

  it("gives up after about 35 seconds and settles on not running", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: false });
    const settled = watcher.settle();
    await vi.advanceTimersByTimeAsync(35_000);
    await settled;
    expect(get(watcher.view)).toMatchObject({ running: false, busy: false });
    expect(getStatus).toHaveBeenCalledTimes(11);
  });

  it("keeps checking through a takeover that needs 30 seconds", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: false });
    const settled = watcher.settle();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(get(watcher.view)).toMatchObject({ running: false, busy: true });
    getStatus.mockResolvedValue({ running: true });
    await vi.advanceTimersByTimeAsync(4000);
    await settled;
    expect(get(watcher.view)).toMatchObject({ running: true, busy: false });
  });

  it("restarts through the main process and waits for the watcher to answer", async () => {
    const watcher = controller();
    getStatus.mockResolvedValueOnce({ running: false }).mockResolvedValue({ running: true });
    const restarting = watcher.restart();
    await vi.advanceTimersByTimeAsync(0);
    expect(restart).toHaveBeenCalledOnce();
    expect(get(watcher.view).restarting).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    await restarting;
    expect(get(watcher.view)).toMatchObject({ running: true, restarting: false, failed: false });
  });

  it("ignores a second Restart while one is under way", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: true });
    const first = watcher.restart();
    void watcher.restart();
    await first;
    expect(restart).toHaveBeenCalledOnce();
  });

  it("flags a refused Restart and re-reads the status", async () => {
    const watcher = controller();
    restart.mockRejectedValue(new Error("Access is denied"));
    getStatus.mockResolvedValue({ running: false });
    await watcher.restart();
    expect(get(watcher.view)).toMatchObject({ running: false, restarting: false, failed: true });
    restart.mockResolvedValue(undefined);
    getStatus.mockResolvedValue({ running: true });
    await watcher.restart();
    expect(get(watcher.view)).toMatchObject({ running: true, failed: false });
  });

  it("stops showing a failed Restart once polling sees the watcher running", async () => {
    const watcher = controller();
    restart.mockRejectedValue(new Error("Access is denied"));
    getStatus.mockResolvedValue({ running: false });
    await watcher.restart();
    expect(get(watcher.view).failed).toBe(true);
    getStatus.mockResolvedValue({ running: true });
    await watcher.refresh();
    expect(get(watcher.view)).toMatchObject({ running: true, failed: false });
  });

  it("keeps a failed Restart showing while the watcher is still not running", async () => {
    const watcher = controller();
    restart.mockRejectedValue(new Error("Access is denied"));
    getStatus.mockResolvedValue({ running: false });
    await watcher.restart();
    await watcher.refresh();
    expect(get(watcher.view)).toMatchObject({ running: false, failed: true });
  });

  it("re-reads the status every fifteen seconds until stopped", async () => {
    const watcher = controller();
    getStatus.mockResolvedValue({ running: true });
    const stop = watcher.watch();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(getStatus).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getStatus).toHaveBeenCalledTimes(3);
  });
});
