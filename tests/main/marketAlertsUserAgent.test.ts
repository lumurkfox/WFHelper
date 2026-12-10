import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WFM_RIVEN_UNAVAILABLE } from "../../config/shared/wfmUnavailable";

// The real wfmClient and scheduler run over a scripted node:https, so the riven
// alert check's User-Agent and clearance path are asserted for real.
let tmpDir: string;

const state = vi.hoisted(() => ({
  scripted: [] as Array<{ status: number; headers?: Record<string, string>; body?: string }>,
  requests: [] as Array<{ path: string; headers: Record<string, string> }>,
}));

vi.mock("node:https", () => {
  const request = (
    options: { path: string; headers: Record<string, string> },
    cb: (res: unknown) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    req.setHeader = () => {};
    req.write = () => {};
    req.destroy = (err: Error) => req.emit("error", err);
    req.end = () => {
      state.requests.push({ path: options.path, headers: { ...options.headers } });
      const next = state.scripted.shift();
      if (!next) {
        queueMicrotask(() => req.emit("error", new Error("no scripted response left")));
        return;
      }
      const res = new EventEmitter() as EventEmitter & Record<string, unknown>;
      res.statusCode = next.status;
      res.headers = next.headers ?? {};
      res.destroy = () => {};
      queueMicrotask(() => {
        cb(res);
        if (next.body) res.emit("data", Buffer.from(next.body, "utf-8"));
        res.emit("end");
      });
    };
    return req;
  };
  return { default: { request }, request };
});

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name !== "userData") throw new Error(`unexpected getPath(${name})`);
      return tmpDir;
    },
    getVersion: () => "9.9.9",
  },
}));

const dispatchMock = vi.hoisted(() => vi.fn());
vi.mock("../../services/notificationChannels", () => ({ dispatch: dispatchMock }));
vi.mock("../../services/wfmCatalog", () => ({ lookupBySlug: vi.fn(async () => null) }));

import {
  getMarketAlertEngineStatus,
  getMarketAlertHits,
  initMarketAlerts,
  resetMarketAlertsForTest,
  runMarketAlertTickForTest,
  saveMarketAlertRule,
} from "../../services/marketAlerts";
import { __test__, clearCsrfToken } from "../../services/wfmClient";
import { __schedulerTest__ } from "../../services/wfmScheduler";
import { auctionSearchBudgetForTest } from "../../services/wfmAuctionSearchBudget";
import { APP_HOMEPAGE_URL } from "../../config/shared/appMeta";

// The app version comes from the electron mock above.
const HONEST_UA = `WFHelper/9.9.9 (+${APP_HOMEPAGE_URL})`;
const CF_BLOCK = {
  status: 403,
  headers: { "cf-mitigated": "challenge" },
  body: "<title>Just a moment...</title>",
};
const auctionsBody = (ids: string[]) =>
  JSON.stringify({
    payload: {
      auctions: ids.map((id) => ({
        id,
        owner: { ingame_name: "Seller", status: "ingame" },
        buyout_price: 100,
        starting_price: null,
        is_direct_sell: true,
        item: {
          type: "riven",
          weapon_url_name: "rubico",
          re_rolls: 1,
          mastery_level: 10,
          mod_rank: 8,
          polarity: "madurai",
          attributes: [{ url_name: "critical_chance", value: 120, positive: true }],
        },
      })),
    },
  });

function startEngine(): void {
  const saved = saveMarketAlertRule(
    {
      id: "rule-riven",
      name: "Crit Rubico",
      kind: "riven",
      cooldownMinutes: 60,
      riven: { weaponUrlName: "rubico", requirePositive: ["critical_chance"] },
    },
    { native: true },
    null,
  );
  if (!saved.ok) throw new Error(saved.error);
  initMarketAlerts({
    deliverNative: vi.fn(),
    getOwnName: () => null,
    getLiveOwnedCount: () => Promise.resolve(null),
    onChanged: vi.fn(),
  });
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "market-alerts-ua-"));
  state.scripted.length = 0;
  state.requests.length = 0;
  dispatchMock.mockClear();
  __test__.setClearanceForTest(null, null);
  __test__.setChallengeSolverForTest(null);
  __test__.resetClearanceCooldownForTest();
  __test__.resetClearanceLatchForTest();
  auctionSearchBudgetForTest.reset();
  clearCsrfToken();
  __schedulerTest__.reset();
  __schedulerTest__.configure({ MAX_RETRIES: 0 });
  resetMarketAlertsForTest();
});

afterEach(() => {
  resetMarketAlertsForTest();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("riven alert check over the real WFM client", () => {
  it("sends the honest user agent and no clearance cookie", async () => {
    // A clearance is held, but the honest path must go first and succeed.
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push({ status: 200, body: auctionsBody(["a1"]) });
    startEngine();

    await runMarketAlertTickForTest();

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0].path).toContain("/auctions/search");
    expect(state.requests[0].headers["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0].headers["Cookie"] ?? "").not.toContain("cf_clearance");
    expect(getMarketAlertHits()).toHaveLength(1);
  });

  it("skips the cycle when the empty answer came over the clearance path", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push(CF_BLOCK, { status: 200, body: auctionsBody([]) });
    startEngine();

    await runMarketAlertTickForTest();

    expect(state.requests[1].headers["User-Agent"]).toBe("UA-held");
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(getMarketAlertHits()).toEqual([]);
    expect(getMarketAlertEngineStatus().lastError).toBe(WFM_RIVEN_UNAVAILABLE);
  });

  it("treats a real empty answer on the honest path as a clean check", async () => {
    state.scripted.push({ status: 200, body: auctionsBody([]) });
    startEngine();

    await runMarketAlertTickForTest();

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(getMarketAlertEngineStatus().lastError).toBeNull();
  });
});
