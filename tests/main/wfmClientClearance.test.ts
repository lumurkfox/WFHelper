import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  scripted: [] as Array<{ status: number; headers?: Record<string, string>; body?: string }>,
  requests: [] as Array<Record<string, string>>,
  hosts: [] as string[],
}));

vi.mock("node:https", () => {
  const request = (
    options: { hostname: string; headers: Record<string, string> },
    cb: (res: unknown) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    req.setHeader = () => {};
    req.write = () => {};
    req.destroy = (err: Error) => req.emit("error", err);
    req.end = () => {
      state.requests.push({ ...options.headers });
      state.hosts.push(options.hostname);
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

import {
  refreshWfmClearance,
  request,
  requestWithClearanceInfo,
  requestPublicGet,
  clearCsrfToken,
  WfmChallengeError,
  __test__,
} from "../../services/wfmClient";
import { auctionSearchBudgetForTest } from "../../services/wfmAuctionSearchBudget";
import { __schedulerTest__ } from "../../services/wfmScheduler";
import { wfmChromiumUserAgent, wfmUserAgent } from "../../services/wfmUserAgent";

const HONEST_UA = wfmUserAgent();
const CF_BLOCK = {
  status: 403,
  headers: { "cf-mitigated": "challenge" },
  body: "<title>Just a moment...</title>",
};

function freshSolver() {
  return vi.fn(async () => {
    __test__.setClearanceForTest("cf_clearance=fresh", "UA-new");
    return true;
  });
}

describe("API calls go out honest, clearance only on a Cloudflare block", () => {
  beforeEach(() => {
    state.scripted.length = 0;
    state.requests.length = 0;
    state.hosts.length = 0;
    __test__.setClearanceForTest(null, null);
    __test__.setChallengeSolverForTest(null);
    __test__.resetClearanceCooldownForTest();
    __test__.resetClearanceLatchForTest();
    auctionSearchBudgetForTest.reset();
    clearCsrfToken();
    __schedulerTest__.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the honest UA and no clearance cookie when none is held", async () => {
    state.scripted.push({ status: 200, body: '{"ok":true}' });

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0]["Cookie"] ?? "").not.toContain("cf_clearance");
  });

  it("goes honest first even while a clearance is held (no latch yet)", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push({ status: 200, body: '{"ok":true}' });

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0]["Cookie"] ?? "").not.toContain("cf_clearance");
    expect(__test__.isClearanceLatchedForTest()).toBe(false);
  });

  it("retries a challenged honest call with the held clearance and its UA", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(CF_BLOCK, { status: 200, body: '{"ok":true}' });

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });

    expect(solver).not.toHaveBeenCalled();
    expect(state.requests).toHaveLength(2);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[1]["User-Agent"]).toBe("UA-held");
    expect(state.requests[1]["Cookie"]).toContain("cf_clearance=held");
  });

  it("re-solves a challenged honest call without a clearance and retries with it", async () => {
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(CF_BLOCK, { status: 200, body: '{"ok":true}' });

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });

    expect(solver).toHaveBeenCalledTimes(1);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0]["Cookie"] ?? "").not.toContain("cf_clearance");
    expect(state.requests[1]["User-Agent"]).toBe("UA-new");
    expect(state.requests[1]["Cookie"]).toContain("cf_clearance=fresh");
  });

  it("latches onto the clearance path, then probes honest again after the latch lapses", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push(CF_BLOCK, { status: 200, body: "{}" });
    await request("GET", "/items");
    expect(__test__.isClearanceLatchedForTest()).toBe(true);

    // Latched: straight to the clearance, no wasted honest request.
    state.requests.length = 0;
    state.scripted.push({ status: 200, body: "{}" });
    await request("GET", "/items");
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe("UA-held");
    expect(state.requests[0]["Cookie"]).toContain("cf_clearance=held");

    // Lapsed: the honest probe comes back.
    vi.setSystemTime(Date.now() + __test__.CLEARANCE_LATCH_MS + 1);
    state.requests.length = 0;
    state.scripted.push({ status: 200, body: "{}" });
    await request("GET", "/items");
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(__test__.isClearanceLatchedForTest()).toBe(false);
  });

  it("sends requestWithClearanceInfo honest only while latched, without touching the latch", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push(CF_BLOCK, { status: 200, body: "{}" });
    await request("GET", "/items");
    expect(__test__.isClearanceLatchedForTest()).toBe(true);

    // Honest answers: kept, not viaClearance, latch untouched.
    state.requests.length = 0;
    state.scripted.push({ status: 200, body: '{"ok":true}' });
    await expect(requestWithClearanceInfo("GET", "/items")).resolves.toEqual({
      body: { ok: true },
      viaClearance: false,
    });
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(__test__.isClearanceLatchedForTest()).toBe(true);

    // A plain latched request keeps skipping the honest probe.
    state.requests.length = 0;
    state.scripted.push({ status: 200, body: "{}" });
    await request("GET", "/items");
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe("UA-held");

    // Honest blocked: the block comes back as is, with no clearance send.
    state.requests.length = 0;
    state.scripted.push(CF_BLOCK);
    await expect(requestWithClearanceInfo("GET", "/items")).rejects.toBeInstanceOf(
      WfmChallengeError,
    );
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(__test__.isClearanceLatchedForTest()).toBe(true);
  });

  it("books an auction-search slot for every clearance fallback send", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    const search = "/auctions/search?type=riven&weapon_url_name=akarius";
    // Nine searches leave one slot in the budget's window.
    for (let i = 0; i < 9; i++) {
      state.scripted.push({ status: 200, body: '{"payload":{"auctions":[]}}' });
      await requestWithClearanceInfo("GET", search);
    }
    state.requests.length = 0;

    // The honest send takes the last slot; the clearance retry needs another,
    // and an interactive search does not wait a minute for it.
    state.scripted.push(CF_BLOCK, { status: 200, body: '{"payload":{"auctions":[]}}' });
    await expect(requestWithClearanceInfo("GET", search)).rejects.toMatchObject({
      code: "WFM_RATE_LIMITED",
    });
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    state.scripted.length = 0;
  });

  it("does not use the clearance or the window for a plain JSON 403 on the honest path", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push({ status: 403, body: '{"error":"forbidden"}' });

    await expect(request("GET", "/items")).rejects.toMatchObject({ status: 403 });

    expect(solver).not.toHaveBeenCalled();
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(__test__.isClearanceLatchedForTest()).toBe(false);
  });

  it("keeps the Chromium UA for the CSRF page fetch, riding the clearance UA when held", async () => {
    const page = { status: 200, body: '<meta name="csrf-token" content="tok">' };

    state.scripted.push(page, { status: 200, body: "{}" });
    await request("POST", "/orders", { json: {} });
    expect(state.hosts).toEqual(["warframe.market", "api.warframe.market"]);
    expect(state.requests[0]["User-Agent"]).toBe(wfmChromiumUserAgent());
    expect(state.requests[0]["Cookie"] ?? "").not.toContain("cf_clearance");
    expect(state.requests[1]["User-Agent"]).toBe(HONEST_UA);

    clearCsrfToken();
    state.requests.length = 0;
    state.hosts.length = 0;
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push(page, { status: 200, body: "{}" });
    await request("POST", "/orders", { json: {} });
    expect(state.hosts).toEqual(["warframe.market", "api.warframe.market"]);
    expect(state.requests[0]["User-Agent"]).toBe("UA-held");
    expect(state.requests[0]["Cookie"]).toContain("cf_clearance=held");
    expect(state.requests[1]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[1]["Cookie"] ?? "").not.toContain("cf_clearance");
  });
});

describe("public reads: honest, a held clearance only on a Cloudflare block, never a window", () => {
  beforeEach(() => {
    state.scripted.length = 0;
    state.requests.length = 0;
    state.hosts.length = 0;
    __test__.setClearanceForTest(null, null);
    __test__.setChallengeSolverForTest(null);
    __test__.resetClearanceCooldownForTest();
    __test__.resetClearanceLatchForTest();
    auctionSearchBudgetForTest.reset();
    clearCsrfToken();
    __schedulerTest__.reset();
  });

  it("goes honest even while a clearance is held", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push({ status: 200, body: '{"ok":true}' });

    await expect(requestPublicGet("v2", "/items/x")).resolves.toEqual({
      status: 200,
      body: { ok: true },
    });

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0]["Cookie"] ?? "").not.toContain("cf_clearance");
  });

  it("retries a Cloudflare block once with the held clearance and latches it", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(CF_BLOCK, { status: 200, body: '{"ok":true}' });

    await expect(requestPublicGet("v2", "/items/x")).resolves.toEqual({
      status: 200,
      body: { ok: true },
    });

    expect(solver).not.toHaveBeenCalled();
    expect(state.requests).toHaveLength(2);
    expect(state.requests[1]["User-Agent"]).toBe("UA-held");
    expect(state.requests[1]["Cookie"]).toContain("cf_clearance=held");
    expect(__test__.isClearanceLatchedForTest()).toBe(true);

    state.requests.length = 0;
    state.scripted.push({ status: 200, body: '{"ok":true}' });
    await requestPublicGet("v2", "/items/y");
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe("UA-held");
  });

  it("returns a Cloudflare block as data without a window when no clearance is held", async () => {
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(CF_BLOCK);

    await expect(requestPublicGet("v2", "/items/x")).resolves.toEqual({
      status: 403,
      body: null,
    });

    expect(solver).not.toHaveBeenCalled();
    expect(state.requests).toHaveLength(1);
  });

  it("keeps a plain 403 honest, without the held clearance", async () => {
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push({ status: 403, body: '{"error":"forbidden"}' });

    await expect(requestPublicGet("v1", "/items/x/statistics")).resolves.toEqual({
      status: 403,
      body: null,
    });

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
  });
});

describe("stale Cloudflare clearance recovery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    state.scripted.length = 0;
    state.requests.length = 0;
    state.hosts.length = 0;
    __test__.setClearanceForTest(null, null);
    __test__.setChallengeSolverForTest(null);
    __test__.resetClearanceCooldownForTest();
    __test__.resetClearanceLatchForTest();
    auctionSearchBudgetForTest.reset();
    clearCsrfToken();
    __schedulerTest__.reset();
  });

  it("re-solves and retries when the held clearance is stale", async () => {
    __test__.setClearanceForTest("cf_clearance=stale", "UA-old");
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(
      { status: 403, body: "error code: 1020" }, // honest probe
      { status: 403, body: "error code: 1020" }, // stale clearance
      { status: 200, body: '{"ok":true}' },
    );

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });

    expect(solver).toHaveBeenCalledTimes(1);
    expect(state.requests).toHaveLength(3);
    expect(state.requests[0]["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[1]["Cookie"]).toContain("cf_clearance=stale");
    expect(state.requests[1]["User-Agent"]).toBe("UA-old");
    expect(state.requests[2]["Cookie"]).toContain("cf_clearance=fresh");
    expect(state.requests[2]["Cookie"]).not.toContain("stale");
    expect(state.requests[2]["User-Agent"]).toBe("UA-new");
  });

  it("re-solves a stale clearance on the latched path with any 403", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    __test__.setClearanceForTest("cf_clearance=held", "UA-held");
    state.scripted.push(CF_BLOCK, { status: 200, body: "{}" });
    await request("GET", "/items");

    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.requests.length = 0;
    state.scripted.push({ status: 403, body: "blocked" }, { status: 200, body: "{}" });
    await expect(request("GET", "/items")).resolves.toEqual({});
    expect(solver).toHaveBeenCalledTimes(1);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[0]["User-Agent"]).toBe("UA-held");
    expect(state.requests[1]["User-Agent"]).toBe("UA-new");
  });

  it("solves at most once per cooldown window", async () => {
    __test__.setClearanceForTest("cf_clearance=stale", "UA-old");
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);

    // honest probe, stale clearance, post-solve retry - all blocked
    state.scripted.push(
      { status: 403, body: "error code: 1020" },
      { status: 403, body: "error code: 1020" },
      { status: 403, body: "error code: 1020" },
    );
    await expect(request("GET", "/items")).rejects.toMatchObject({
      code: "WFM_API_ERROR",
      status: 403,
    });
    expect(solver).toHaveBeenCalledTimes(1);
    expect(state.requests).toHaveLength(3);

    // honest probe and the fresh clearance blocked again: cooldown holds the solve
    state.scripted.push({ status: 403, body: "error code: 1020" }, { status: 403, body: "x" });
    await expect(request("GET", "/items")).rejects.toMatchObject({ status: 403 });
    expect(solver).toHaveBeenCalledTimes(1);
    expect(state.requests).toHaveLength(5);
  });

  it("shares one in-flight solve between concurrent refreshes", async () => {
    __test__.setClearanceForTest("cf_clearance=stale", "UA-old");
    let finish: (ok: boolean) => void = () => {};
    const solver = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    __test__.setChallengeSolverForTest(solver);

    const first = refreshWfmClearance();
    const second = refreshWfmClearance();
    finish(true);

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(solver).toHaveBeenCalledTimes(1);

    // Once the solve is done the cooldown applies again.
    await expect(refreshWfmClearance()).resolves.toBe(false);
    expect(solver).toHaveBeenCalledTimes(1);
  });

  it("leaves plain API 403s alone when no clearance is held", async () => {
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push({ status: 403, body: '{"error":"forbidden"}' });

    await expect(request("GET", "/items")).rejects.toMatchObject({ status: 403 });
    expect(solver).not.toHaveBeenCalled();
    expect(state.requests).toHaveLength(1);
  });

  it("solves on a Cloudflare challenge response even without a held clearance", async () => {
    const solver = freshSolver();
    __test__.setChallengeSolverForTest(solver);
    state.scripted.push(CF_BLOCK, { status: 200, body: '{"ok":true}' });

    await expect(request("GET", "/items")).resolves.toEqual({ ok: true });
    expect(solver).toHaveBeenCalledTimes(1);
  });
});
