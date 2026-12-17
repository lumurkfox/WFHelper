import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  running: false as boolean | null,
  userData: "",
  info: vi.fn(),
  cache: vi.fn(),
  nativeScan: vi.fn(async () => ({ authz: null as string | null, reason: "process-not-found" })),
  getInventory: vi.fn<
    (
      url: string,
      options: unknown,
      onResponse: (response: Readable & { statusCode: number }) => void,
    ) => EventEmitter
  >(() => {
    throw new Error("unexpected fetch");
  }),
  spawn: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => h.userData, isPackaged: false },
}));
vi.mock("node:child_process", () => ({ spawn: h.spawn }));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: h.info, warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/gameMemoryWin", () => ({ readGameAuthzWin: h.nativeScan }));
vi.mock("../../services/codexProfile", () => ({
  getCachedAuthz: () => ({ authz: null }),
  cacheAuthz: h.cache,
  noteAuthz: vi.fn(),
  noteInventorySnapshot: vi.fn(),
  invalidateCachedAuthz: vi.fn(),
}));
vi.mock("node:https", () => ({
  default: { get: h.getInventory },
}));
// No EE.log found: a scan miss can only be read as not-logged-in.
vi.mock("../../services/eeLogPath", () => ({ resolveEeLogPath: () => null }));
vi.mock("../../services/warframeStatus", () => ({
  getWarframeProcessState: () => h.running,
  isWarframeRunningCached: () => h.running,
}));

type Runner = typeof import("../../services/apiHelperRunner");

const realPlatform = process.platform;
const INTERVAL = 600_000;
const RETRY = 90_000;
h.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-helper-poll-"));
let runner: Runner;

function loggedWaiting(): number {
  return h.info.mock.calls.filter(([line]) => String(line).startsWith("Warframe is not running"))
    .length;
}

function deferScan(): (result: Awaited<ReturnType<typeof h.nativeScan>>) => void {
  let finish!: (result: Awaited<ReturnType<typeof h.nativeScan>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof h.nativeScan>>>((resolve) => {
    finish = resolve;
  });
  h.nativeScan.mockReturnValueOnce(pending);
  return finish;
}

function mockInventoryResponse(inventory: string): void {
  h.getInventory.mockImplementationOnce((_url, _options, onResponse) => {
    onResponse(Object.assign(Readable.from([Buffer.from(inventory)]), { statusCode: 200 }));
    return Object.assign(new EventEmitter(), { setTimeout: vi.fn() });
  });
}

beforeEach(async () => {
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  h.running = false;
  runner = await import("../../services/apiHelperRunner");
});

afterEach(() => {
  runner.stopPolling();
  vi.useRealTimers();
  Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
});

afterAll(() => {
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe("helper polling while Warframe is closed", () => {
  it("settles scheduled runs as game-not-running without starting the helper", async () => {
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(RETRY * 4);
    expect(h.nativeScan).not.toHaveBeenCalled();
    expect(h.spawn).not.toHaveBeenCalled();
    expect(runner.getStatus()).toMatchObject({
      running: false,
      lastRunOk: false,
      lastRunReason: "game-not-running",
    });
    expect(loggedWaiting()).toBe(1);
    expect(h.info.mock.calls.some(([line]) => String(line).includes("retrying in"))).toBe(false);
  });

  it("runs on the first poll after the game starts", async () => {
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(RETRY);
    h.running = true;
    await vi.advanceTimersByTimeAsync(RETRY);
    expect(h.nativeScan).toHaveBeenCalledOnce();
  });

  it("still runs when the game state is unknown", async () => {
    h.running = null;
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.nativeScan).toHaveBeenCalledOnce();
    expect(loggedWaiting()).toBe(0);
  });

  it("keeps the fast fetch after a game login", async () => {
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(0);
    runner.runAfterGameLogin();
    await vi.advanceTimersByTimeAsync(250);
    expect(h.nativeScan).toHaveBeenCalledOnce();
  });

  it("leaves a direct runOnce ungated", async () => {
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(h.nativeScan).toHaveBeenCalledOnce();
    expect(runner.getStatus().lastRunReason).toBe("game-not-running");
  });
});

it("bounds startup and repeat delays for future and stale mtimes", () => {
  expect(runner.initialHelperPollDelayMs(INTERVAL, -7.9e9)).toBe(INTERVAL);
  expect(runner.initialHelperPollDelayMs(INTERVAL, INTERVAL + 1)).toBe(0);
  expect(runner.initialHelperPollDelayMs(INTERVAL, Number.MAX_VALUE)).toBe(0);
  expect(runner.initialHelperPollDelayMs(INTERVAL, 100)).toBe(INTERVAL - 100);
  expect(runner.initialHelperPollDelayMs(9e9, -1)).toBe(2_147_483_647);
  expect(runner.nextHelperPollDelayMs(true, null, 9e9)).toBe(2_147_483_647);
});

it("shares a pending manual run's successful result and writes inventory after stopPolling", async () => {
  const finish = deferScan();
  const inventory = '{"Items":[]}';
  const inventoryPath = path.join(h.userData, "api-helper", "inventory.json");
  mockInventoryResponse(inventory);

  try {
    const run = runner.runOnce();
    const joined = runner.runOnce();
    expect(h.nativeScan).toHaveBeenCalledOnce();
    runner.stopPolling();
    finish({ authz: "?test", reason: "ok" });

    await expect(run).resolves.toBe(true);
    await expect(joined).resolves.toBe(true);
    expect(joined).toBe(run);
    expect(runner.getStatus()).toMatchObject({
      running: false,
      lastRunAt: Date.now(),
      lastRunOk: true,
    });
    expect(fs.readFileSync(inventoryPath, "utf8")).toBe(inventory);
  } finally {
    h.getInventory.mockReset();
    fs.rmSync(inventoryPath, { force: true });
  }
});

it("keeps a restarted poller from overlapping the pending scan or notifying its old session", async () => {
  runner.startPolling(INTERVAL);
  runner.stopPolling();
  expect(runner.getStatus().lastRunReason).toBe("game-not-running");

  h.running = true;
  const finish = deferScan();
  const oldNotify = vi.fn();
  const newNotify = vi.fn();
  const inventory = '{"Items":[]}';
  const inventoryPath = path.join(h.userData, "api-helper", "inventory.json");
  mockInventoryResponse(inventory);

  try {
    runner.startPolling(INTERVAL, oldNotify);
    runner.stopPolling();
    runner.startPolling(INTERVAL, newNotify);

    finish({ authz: "?test", reason: "ok" });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.nativeScan).toHaveBeenCalledOnce();
    expect(oldNotify).not.toHaveBeenCalled();
    expect(newNotify).toHaveBeenCalledExactlyOnceWith(true);
    expect(fs.readFileSync(inventoryPath, "utf8")).toBe(inventory);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(INTERVAL - 1);
    expect(h.nativeScan).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.nativeScan).toHaveBeenCalledTimes(2);
  } finally {
    h.getInventory.mockReset();
    fs.rmSync(inventoryPath, { force: true });
  }
});

it("settles a late poll after stopPolling without notifying or rescheduling", async () => {
  h.running = true;
  const finish = deferScan();
  const notify = vi.fn();
  runner.startPolling(INTERVAL, notify);
  runner.stopPolling();

  finish({ authz: null, reason: "process-not-found" });
  await vi.advanceTimersByTimeAsync(0);

  expect(vi.getTimerCount()).toBe(0);
  expect(notify).not.toHaveBeenCalled();
  expect(runner.getStatus()).toMatchObject({
    running: false,
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunReason: "game-not-running",
  });
});

it("discards a late scan after cancelForQuit without writing or rescheduling", async () => {
  h.running = true;
  const finish = deferScan();
  const notify = vi.fn();
  runner.startPolling(INTERVAL, notify);
  runner.cancelForQuit();
  finish({ authz: "late", reason: "ok" });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.cache).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(runner.getStatus()).toMatchObject({ running: false, lastRunAt: null });
});

it("starts a fresh run after cancelForQuit and shares it after the cancelled run settles", async () => {
  const finishCancelled = deferScan();
  const cancelled = runner.runOnce();
  runner.cancelForQuit();

  const finishFresh = deferScan();
  const fresh = runner.runOnce();
  expect(fresh).not.toBe(cancelled);
  expect(h.nativeScan).toHaveBeenCalledTimes(2);

  finishCancelled({ authz: "late", reason: "ok" });
  await expect(cancelled).resolves.toBe(false);
  expect(runner.getStatus().running).toBe(true);
  const joined = runner.runOnce();

  const inventory = '{"Items":[]}';
  const inventoryPath = path.join(h.userData, "api-helper", "inventory.json");
  mockInventoryResponse(inventory);
  try {
    finishFresh({ authz: "?fresh", reason: "ok" });
    await expect(fresh).resolves.toBe(true);
    await expect(joined).resolves.toBe(true);
    expect(h.nativeScan).toHaveBeenCalledTimes(2);
  } finally {
    h.getInventory.mockReset();
    fs.rmSync(inventoryPath, { force: true });
  }
});

describe("helper polling while the game sits logged out", () => {
  beforeEach(() => {
    h.running = true;
    h.nativeScan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
  });

  afterEach(() => {
    h.nativeScan.mockReset();
    h.nativeScan.mockResolvedValue({ authz: null, reason: "process-not-found" });
  });

  it("rescans less often each time, up to the regular interval", async () => {
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.nativeScan).toHaveBeenCalledTimes(1);
    expect(runner.getStatus().lastRunReason).toBe("not-logged-in");

    let scans = 1;
    for (const wait of [90_000, 180_000, 360_000, 600_000, 600_000]) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(h.nativeScan).toHaveBeenCalledTimes(scans);
      await vi.advanceTimersByTimeAsync(1);
      scans += 1;
      expect(h.nativeScan).toHaveBeenCalledTimes(scans);
    }
  });

  it("starts the backoff over after a run that ends any other way", async () => {
    runner.startPolling(INTERVAL);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.nativeScan).toHaveBeenCalledTimes(2);

    // The game closed: the next poll settles game-not-running without a scan.
    h.running = false;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(h.nativeScan).toHaveBeenCalledTimes(2);

    h.running = true;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.nativeScan).toHaveBeenCalledTimes(3);
    // Back at the first step, not the third.
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.nativeScan).toHaveBeenCalledTimes(4);
  });
});
