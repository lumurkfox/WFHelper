import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real wfmClient runs over a scripted node:https, so the User-Agent, the
// clearance path and the error shapes are the ones production produces.
const state = vi.hoisted(() => ({
  scripted: [] as Array<{
    status?: number;
    headers?: Record<string, string>;
    body?: string;
    error?: Error;
  }>,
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
      if (next.error) {
        const failure = next.error;
        queueMicrotask(() => req.emit("error", failure));
        return;
      }
      const res = new EventEmitter() as EventEmitter & Record<string, unknown>;
      res.statusCode = next.status ?? 200;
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

import { __test__, clearCsrfToken, request } from "../../services/wfmClient";
import { __schedulerTest__ } from "../../services/wfmScheduler";
import { auctionSearchBudgetForTest } from "../../services/wfmAuctionSearchBudget";
import { wfmUserAgent } from "../../services/wfmUserAgent";
import { searchSimilarRivens } from "../../services/wfmRivenSearch";
import { WfmApiError } from "../../services/wfmTypes";

const HONEST_UA = wfmUserAgent();
const CF_BLOCK = {
  status: 403,
  headers: { "cf-mitigated": "challenge" },
  body: "<title>Just a moment...</title>",
};

const auction = (id: string) => ({
  id,
  owner: { ingame_name: "Seller", status: "ingame" },
  buyout_price: 100,
  starting_price: null,
  is_direct_sell: true,
  item: {
    type: "riven",
    re_rolls: 1,
    attributes: [{ url_name: "critical_chance", value: 120, positive: true }],
  },
});
const auctions = (...ids: string[]) => JSON.stringify({ payload: { auctions: ids.map(auction) } });
const EMPTY = { status: 200, body: auctions() };

// The result cache is keyed by slug, so every test searches its own weapon.
let slugCounter = 0;
const freshSlug = () => `weapon-${++slugCounter}`;

function holdClearance(): void {
  __test__.setClearanceForTest("cf_clearance=held", "UA-held");
}

beforeEach(() => {
  state.scripted.length = 0;
  state.requests.length = 0;
  __test__.setClearanceForTest(null, null);
  __test__.setChallengeSolverForTest(null);
  __test__.resetClearanceCooldownForTest();
  __test__.resetClearanceLatchForTest();
  auctionSearchBudgetForTest.reset();
  clearCsrfToken();
  __schedulerTest__.reset();
  // One send per call: the status is what is under test, not the retry pacing.
  __schedulerTest__.configure({ MAX_RETRIES: 0 });
});

describe("searchSimilarRivens request identity", () => {
  it("sends the honest user agent and no clearance cookie", async () => {
    state.scripted.push({ status: 200, body: auctions("a1") }, EMPTY);

    const result = await searchSimilarRivens(freshSlug());

    expect(result.status).toBe("ok");
    expect(state.requests.length).toBeGreaterThan(0);
    for (const sent of state.requests) {
      expect(sent.path).toContain("/auctions/search");
      expect(sent.headers["User-Agent"]).toBe(HONEST_UA);
      expect(sent.headers["Cookie"] ?? "").not.toContain("cf_clearance");
    }
  });

  it("stays honest even while a clearance is held", async () => {
    holdClearance();
    state.scripted.push(EMPTY);

    await searchSimilarRivens(freshSlug());

    expect(state.requests[0].headers["User-Agent"]).toBe(HONEST_UA);
    expect(state.requests[0].headers["Cookie"] ?? "").not.toContain("cf_clearance");
  });
});

// An unrelated call that only worked with the clearance latches the clearance path.
async function latchClearanceViaUnrelatedCall(): Promise<void> {
  holdClearance();
  state.scripted.push(CF_BLOCK, { status: 200, body: "{}" });
  await request("GET", "/items");
  expect(__test__.isClearanceLatchedForTest()).toBe(true);
  state.requests.length = 0;
}

describe("searchSimilarRivens while the clearance latch holds", () => {
  it("still probes honest and keeps the listings the honest path answers", async () => {
    await latchClearanceViaUnrelatedCall();
    state.scripted.push({ status: 200, body: auctions("a1") }, EMPTY);

    const result = await searchSimilarRivens(freshSlug());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.listings.map((l) => l.id)).toEqual(["a1"]);
    expect(state.requests.length).toBeGreaterThan(0);
    for (const sent of state.requests) {
      expect(sent.headers["User-Agent"]).toBe(HONEST_UA);
      expect(sent.headers["Cookie"] ?? "").not.toContain("cf_clearance");
    }
    // Other endpoints may still be blocked: the search must not lift the latch.
    expect(__test__.isClearanceLatchedForTest()).toBe(true);
  });

  it("reports a challenge without a clearance send when the honest probe is blocked", async () => {
    await latchClearanceViaUnrelatedCall();
    state.scripted.push(CF_BLOCK, EMPTY);

    const result = await searchSimilarRivens(freshSlug());

    // The clearance path only ever answers an auction search with an empty list.
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0].headers["User-Agent"]).toBe(HONEST_UA);
    expect(result).toEqual({ status: "unavailable", reason: "challenge" });
    expect(__test__.isClearanceLatchedForTest()).toBe(true);
    state.scripted.length = 0;
  });

  it("leaves a plain request on the clearance path without an honest probe", async () => {
    await latchClearanceViaUnrelatedCall();
    state.scripted.push({ status: 200, body: "{}" });

    await request("GET", "/items");

    expect(state.requests).toHaveLength(1);
    expect(state.requests[0].headers["User-Agent"]).toBe("UA-held");
  });
});

describe("searchSimilarRivens status", () => {
  it("returns ok with listings when WFM answers on the honest path", async () => {
    state.scripted.push(
      { status: 200, body: auctions("a1", "a2") },
      { status: 200, body: auctions("a3") },
    );

    const result = await searchSimilarRivens(freshSlug());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.listings.map((l) => l.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("returns ok with no listings for a real empty answer on the honest path", async () => {
    state.scripted.push(EMPTY);

    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({ status: "ok", listings: [] });
  });

  it("returns unavailable clearance-empty for an empty answer over the clearance path", async () => {
    holdClearance();
    state.scripted.push(CF_BLOCK, EMPTY);

    const result = await searchSimilarRivens(freshSlug());

    expect(state.requests[1].headers["User-Agent"]).toBe("UA-held");
    expect(result).toEqual({ status: "unavailable", reason: "clearance-empty" });
  });

  it("does not cache an unavailable answer", async () => {
    holdClearance();
    const slug = freshSlug();
    state.scripted.push(CF_BLOCK, EMPTY);
    await expect(searchSimilarRivens(slug)).resolves.toMatchObject({ status: "unavailable" });

    // The flag lifts: the very next search must go out again and succeed.
    __test__.resetClearanceLatchForTest();
    state.scripted.push({ status: 200, body: auctions("a1") }, EMPTY);
    const result = await searchSimilarRivens(slug);
    expect(result.status).toBe("ok");
  });

  it("returns ok with the listings when a non-empty answer came over the clearance path", async () => {
    holdClearance();
    state.scripted.push(CF_BLOCK, { status: 200, body: auctions("a1") }, EMPTY);

    const result = await searchSimilarRivens(freshSlug());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.listings.map((l) => l.id)).toEqual(["a1"]);
  });

  it("returns unavailable timeout when the request times out", async () => {
    state.scripted.push({
      error: new WfmApiError("WFM request timeout after 20000ms", "WFM_TIMEOUT"),
    });

    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "timeout",
    });
  });

  it("returns specific unavailable details for 403, 429 and a full queue", async () => {
    state.scripted.push({ status: 403, body: '{"error":"forbidden"}' });
    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "refused",
      httpStatus: 403,
    });

    __schedulerTest__.reset();
    __schedulerTest__.configure({ MAX_RETRIES: 0 });
    state.scripted.push({ status: 429, headers: { "retry-after": "1" }, body: "{}" });
    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "rate-limited",
      retryAfterSec: 1,
    });

    __schedulerTest__.reset();
    __schedulerTest__.configure({ MAX_QUEUE_DEPTH: 0 });
    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "queue-full",
    });
  });

  it("returns unavailable challenge when the Cloudflare block is not solved", async () => {
    __test__.setChallengeSolverForTest(async () => false);
    state.scripted.push(CF_BLOCK);

    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "challenge",
    });
  });

  it("returns server-error for a 5xx response and failed for a dropped connection", async () => {
    state.scripted.push({ status: 502, body: "bad gateway" });
    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "server-error",
      httpStatus: 502,
    });

    state.scripted.push({ error: new Error("socket hang up") });
    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "failed",
    });
  });

  it("is unavailable when a later page fails, instead of a half answer", async () => {
    state.scripted.push(
      { status: 200, body: auctions("a1") },
      { status: 502, body: "bad gateway" },
    );

    await expect(searchSimilarRivens(freshSlug())).resolves.toEqual({
      status: "unavailable",
      reason: "server-error",
      httpStatus: 502,
    });
  });
});
