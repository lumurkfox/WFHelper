import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  userData: "",
  cached: { authz: null as string | null, reason: "api-failure" },
  getCached: vi.fn(),
  cache: vi.fn(),
  invalidate: vi.fn(),
  nativeScan: vi.fn(),
  httpGet: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => h.userData, isPackaged: false },
}));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/gameMemoryWin", () => ({ readGameAuthzWin: h.nativeScan }));
vi.mock("../../services/warframeStatus", () => ({
  getWarframeProcessState: () => true,
  isWarframeRunningCached: () => true,
}));
vi.mock("../../services/codexProfile", () => ({
  getCachedAuthz: h.getCached,
  cacheAuthz: h.cache,
  invalidateCachedAuthz: h.invalidate,
  noteAuthz: vi.fn(),
  noteInventorySnapshot: vi.fn(),
}));
vi.mock("node:https", () => {
  const get = (url: string, _opts: unknown, cb: (res: unknown) => void) => {
    const { statusCode, body } = h.httpGet(url) as { statusCode: number; body: Buffer };
    const handlers: Record<string, (arg?: unknown) => void> = {};
    queueMicrotask(() => {
      cb({
        statusCode,
        headers: {},
        on: (ev: string, fn: (arg?: unknown) => void) => {
          handlers[ev] = fn;
        },
        destroy: () => {},
      });
      handlers.data?.(body);
      handlers.end?.();
    });
    return { setTimeout: () => {}, on: () => {}, destroy: () => {} };
  };
  return { default: { get }, get };
});

type Runner = typeof import("../../services/apiHelperRunner");

const realPlatform = process.platform;
h.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-helper-cached-"));
let runner: Runner;

const ok = { statusCode: 200, body: Buffer.from("{}") };
const rejected = { statusCode: 403, body: Buffer.from("no") };

beforeEach(async () => {
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  vi.resetModules();
  vi.clearAllMocks();
  h.getCached.mockImplementation(() => h.cached);
  h.cached = { authz: null, reason: "api-failure" };
  runner = await import("../../services/apiHelperRunner");
});

afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
});

afterAll(() => {
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe("runOnce with a cached auth token (Windows)", () => {
  it("invalidates a stale cached token, rescans and retries the fetch in the same run", async () => {
    h.cached = { authz: "?accountId=old&nonce=1", reason: "cached" };
    h.nativeScan.mockResolvedValue({ authz: "?accountId=new&nonce=2", reason: "scan" });
    h.httpGet.mockImplementation((url: string) => (url.includes("=old") ? rejected : ok));

    await expect(runner.runOnce()).resolves.toBe(true);

    expect(h.invalidate).toHaveBeenCalledOnce();
    expect(h.nativeScan).toHaveBeenCalledOnce();
    expect(h.cache).toHaveBeenCalledWith({ authz: "?accountId=new&nonce=2", reason: "scan" });
    const urls = h.httpGet.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.includes("=new"))).toBe(true);
    expect(runner.getStatus().lastRunOk).toBe(true);
  });

  it("settles with the scan reason when the rescan finds nothing", async () => {
    h.cached = { authz: "?accountId=old", reason: "cached" };
    h.nativeScan.mockResolvedValue({ authz: null, reason: "process-not-found" });
    h.httpGet.mockReturnValue(rejected);

    await expect(runner.runOnce()).resolves.toBe(false);

    expect(h.invalidate).toHaveBeenCalledOnce();
    expect(runner.getStatus().lastRunReason).toBe("game-not-running");
  });

  it("uses the scanned token directly when the cache cannot persist it", async () => {
    h.nativeScan.mockResolvedValue({ authz: "?accountId=fresh", reason: "scan" });
    h.httpGet.mockReturnValue(ok);

    await expect(runner.runOnce()).resolves.toBe(true);

    expect(h.cache).toHaveBeenCalledOnce();
    expect(h.httpGet.mock.calls.some(([u]) => String(u).includes("=fresh"))).toBe(true);
    expect(h.nativeScan).toHaveBeenCalledOnce();
  });

  it("does not rescan again when a freshly scanned token fails", async () => {
    h.nativeScan.mockResolvedValue({ authz: "?accountId=fresh", reason: "scan" });
    h.httpGet.mockReturnValue(rejected);

    await expect(runner.runOnce()).resolves.toBe(false);

    expect(h.nativeScan).toHaveBeenCalledOnce();
    expect(h.invalidate).toHaveBeenCalledOnce();
    expect(runner.getStatus().lastRunReason).toBe("api-failed");
  });

  it("asks for live vendor stock once, on the inventory's host with the same auth", async () => {
    h.cached = { authz: "?accountId=live&nonce=7", reason: "cached" };
    h.httpGet.mockImplementation((url: string) =>
      url.startsWith("https://api.warframe.com/api/inventory.php") ? rejected : ok,
    );
    const vendorUrls = () =>
      h.httpGet.mock.calls.map(([u]) => String(u)).filter((u) => u.includes("getVendorInfo"));

    await expect(runner.runOnce()).resolves.toBe(true);
    await vi.waitFor(() => expect(vendorUrls()).toHaveLength(3));

    for (const url of vendorUrls()) {
      expect(url).toMatch(
        /^https:\/\/mobile\.warframe\.com\/api\/getVendorInfo\.php\?accountId=live&nonce=7&vendor=%2FLotus%2F/,
      );
    }
  });
});
