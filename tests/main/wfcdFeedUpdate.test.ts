import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { trimWfcdCategory, WFCD_FEED_CATEGORIES } from "../../config/shared/wfcdCategories";
import * as atomic from "../../services/atomicFile";
import * as data from "../../services/bundledGameData";
import {
  applyCachedWfcdCategories,
  startWfcdFeedUpdates,
  stopWfcdFeedUpdates,
} from "../../services/wfcdFeedUpdate";
import { verifyAndStoreWfcdCategory } from "../../services/wfcdFeedVerify";

const state = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => state.userData, getVersion: () => "9.9.9" },
}));

const bundled = data.readWfcdVersion()!;
const [major, minor, patch] = bundled.split(".").map(Number);
const version = `${major}.${minor}.${patch + 1}`;
const publishedAt = "2026-09-25T10:00:00.000Z";
const getOverride = data.getWfcdCategoryOverride;
const verify = vi.fn(async (...args: Parameters<typeof verifyAndStoreWfcdCategory>) =>
  verifyAndStoreWfcdCategory(...args),
);
const changed = vi.fn();
const onLive = vi.fn();
const start = () => startWfcdFeedUpdates(changed, verify, onLive);
const cache = (file: string) => path.join(state.userData, "wfcd-feed", file);
const indexFile = () => cache("index.json");
const readIndex = () => JSON.parse(fs.readFileSync(indexFile(), "utf8"));

function fixture(category: "Archwing" | "Arch-Melee" | "Components", suffix = "") {
  const { rows } = trimWfcdCategory(category, data.readWfcdItems([category]))!;
  rows[0].name = String(rows[0].name) + suffix;
  const text = JSON.stringify(rows);
  const hash = createHash("sha256").update(text).digest("hex");
  const count = rows.length;
  return {
    category,
    text,
    entry: { hash, count, version },
    body: { ok: true, category, hash, count, rows },
    file: () => cache(`${category}.${hash}.json`),
  };
}

const wing = fixture("Archwing");
const replacement = fixture("Archwing", " updated");
const melee = fixture("Arch-Melee");
const components = fixture("Components");
const newComponents = fixture("Components", " updated");

function seed(...fixtures: (typeof wing)[]) {
  fs.mkdirSync(cache(""), { recursive: true });
  const categories = Object.fromEntries(
    fixtures.map((f) => {
      fs.writeFileSync(f.file(), f.text);
      return [f.category, f.entry];
    }),
  );
  fs.writeFileSync(indexFile(), JSON.stringify({ categories, publishedAt, etag: '"old"' }));
}

function manifest(categories: Record<string, unknown>, etag = '"new"') {
  return Response.json({ ok: true, version, publishedAt, categories }, { headers: { etag } });
}

function stubFetch(...responses: Response[]) {
  const mock = vi.fn(async (_url: string, _init?: Parameters<typeof fetch>[1]) => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected request");
    return response;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function watchIndexWrites() {
  const writes = vi.spyOn(atomic, "writeFileAtomicSync");
  return () => writes.mock.calls.filter(([file]) => file === indexFile());
}

beforeEach(() => {
  state.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-feed-"));
  vi.stubEnv("VITE_WFM_BACKEND_URL", "https://feed.test/");
  vi.spyOn(data, "preloadWfcdCategory");
  applyCachedWfcdCategories();
});

afterEach(() => {
  stopWfcdFeedUpdates();
  for (const category of WFCD_FEED_CATEGORIES) {
    if (getOverride(category)) data.setWfcdCategoryOverride(category, null);
  }
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  fs.rmSync(state.userData, { recursive: true, force: true });
});

it("keeps the active override and skips all writes and preloads on 304", async () => {
  seed(wing);
  applyCachedWfcdCategories();
  const active = getOverride("Archwing");
  const writes = watchIndexWrites();
  const request = stubFetch(new Response(null, { status: 304 }));
  const started = start();
  expect(onLive.mock.calls).toEqual([[true]]);
  await started;
  expect(onLive.mock.calls).toEqual([[true]]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe("https://feed.test/v1/wfcd/manifest");
  expect(new Headers(request.mock.calls[0][1]?.headers).get("if-none-match")).toBe('"old"');
  expect(getOverride("Archwing")).toBe(active);
  expect(writes()).toHaveLength(0);
  expect(data.preloadWfcdCategory).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("replaces only the changed hash and retires the previous file after publishing", async () => {
  seed(wing, melee);
  applyCachedWfcdCategories();
  const unchanged = getOverride("Arch-Melee");
  const writes = watchIndexWrites();
  const request = stubFetch(
    manifest({ Archwing: replacement.entry, "Arch-Melee": melee.entry }),
    Response.json(replacement.body),
  );
  changed.mockImplementationOnce(() => fs.existsSync(wing.file()));
  await start();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0]).toBe(
    `https://feed.test/v1/wfcd/Archwing?h=${replacement.entry.hash}`,
  );
  expect(getOverride("Archwing")).toEqual({ file: replacement.file(), version, publishedAt });
  expect(getOverride("Arch-Melee")).toBe(unchanged);
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(writes()).toHaveLength(1);
  expect(readIndex().categories.Archwing).toEqual(replacement.entry);
  expect(data.preloadWfcdCategory).toHaveBeenCalledTimes(1);
  expect(data.preloadWfcdCategory).toHaveBeenCalledWith("Archwing");
  expect(data.preloadWfcdCategory).toHaveBeenCalledBefore(changed);
  expect(changed).toHaveReturnedWith(false);
  expect(changed).toHaveBeenCalledTimes(1);
});

it.each([404, 500, 200])(
  "keeps the previous index on failed category HTTP %i and retries with the old tag",
  async (status) => {
    seed(wing);
    applyCachedWfcdCategories();
    const active = getOverride("Archwing");
    const request = stubFetch(
      manifest({ Archwing: replacement.entry }),
      Response.json(
        status === 200
          ? { ...replacement.body, rows: wing.body.rows }
          : { ok: false, error: "wfcd_not_found" },
        { status },
      ),
      new Response(null, { status: 304 }),
    );
    await start();
    expect(getOverride("Archwing")).toBe(active);
    expect(fs.readFileSync(wing.file(), "utf8")).toBe(wing.text);
    expect(readIndex()).toMatchObject({ etag: '"old"', categories: { Archwing: wing.entry } });
    expect(changed).not.toHaveBeenCalled();
    expect(data.preloadWfcdCategory).not.toHaveBeenCalled();
    stopWfcdFeedUpdates();
    await start();
    expect(new Headers(request.mock.calls[2][1]?.headers).get("if-none-match")).toBe('"old"');
  },
);

it.each([false, true])(
  "rolls back a partial refresh and retries it (orphan file: %s)",
  async (orphan) => {
    seed(wing, melee, components);
    if (orphan) fs.writeFileSync(replacement.file(), replacement.text);
    applyCachedWfcdCategories();
    const oldIndex = fs.readFileSync(indexFile(), "utf8");
    const oldWing = getOverride("Archwing");
    const oldMelee = getOverride("Arch-Melee");
    const oldComponents = getOverride("Components");
    const categories = { Archwing: replacement.entry, Components: newComponents.entry };
    const request = stubFetch(
      manifest(categories),
      Response.json(replacement.body),
      new Response(null, { status: 500 }),
      manifest(categories),
      Response.json(replacement.body),
      Response.json(newComponents.body),
    );
    const writes = watchIndexWrites();
    let requestsDuringVerification = 0;
    verify.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      requestsDuringVerification = request.mock.calls.length;
      return verifyAndStoreWfcdCategory(...args);
    });
    await start();
    expect(requestsDuringVerification).toBe(2);
    expect(request).toHaveBeenCalledTimes(3);
    await expect(verify.mock.results[0].value).resolves.toEqual({ ok: true });
    expect(getOverride("Archwing")).toBe(oldWing);
    expect(getOverride("Arch-Melee")).toBe(oldMelee);
    expect(getOverride("Components")).toBe(oldComponents);
    expect(fs.readFileSync(indexFile(), "utf8")).toBe(oldIndex);
    expect(writes()).toHaveLength(0);
    expect(fs.existsSync(replacement.file())).toBe(false);
    expect(fs.existsSync(wing.file())).toBe(true);
    expect(fs.existsSync(components.file())).toBe(true);
    expect(data.preloadWfcdCategory).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();

    stopWfcdFeedUpdates();
    await start();
    expect(request).toHaveBeenCalledTimes(6);
    expect(new Headers(request.mock.calls[3][1]?.headers).get("if-none-match")).toBe('"old"');
    expect(getOverride("Archwing")?.file).toBe(replacement.file());
    expect(getOverride("Arch-Melee")).toBeNull();
    expect(getOverride("Components")?.file).toBe(newComponents.file());
    expect(readIndex()).toEqual({ etag: '"new"', publishedAt, categories });
    expect(fs.existsSync(wing.file())).toBe(false);
    expect(fs.existsSync(melee.file())).toBe(false);
    expect(fs.existsSync(components.file())).toBe(false);
    expect(writes()).toHaveLength(1);
    expect(changed).toHaveBeenCalledTimes(1);
  },
);

it("reverts every active category on manifest 404 and removes orphan files too", async () => {
  seed(wing, melee);
  fs.writeFileSync(replacement.file(), "orphan");
  applyCachedWfcdCategories();
  stubFetch(Response.json({ ok: false, error: "wfcd_not_ready" }, { status: 404 }));
  await start();
  expect(getOverride("Archwing")).toBeNull();
  expect(getOverride("Arch-Melee")).toBeNull();
  expect(fs.existsSync(cache(""))).toBe(false);
  expect(vi.mocked(data.preloadWfcdCategory).mock.calls).toEqual([["Archwing"], ["Arch-Melee"]]);
  expect(changed).toHaveBeenCalledTimes(1);
});

it("starts offline without a cached index and keeps the legacy cache on a manifest 404", async () => {
  const old = path.join(state.userData, "wfcd-relics.json");
  fs.writeFileSync(old, "{}");
  stubFetch(new Response("missing", { status: 404 }));
  const started = start();
  expect(onLive.mock.calls).toEqual([[false]]);
  await started;
  expect(onLive.mock.calls).toEqual([[false]]);
  expect(fs.readFileSync(old, "utf8")).toBe("{}");
  expect(changed).not.toHaveBeenCalled();
  expect(data.preloadWfcdCategory).not.toHaveBeenCalled();
});

it("reports only applied manifests and 404s that flip the live state", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  stubFetch(
    manifest({ Archwing: wing.entry }),
    new Response(null, { status: 500 }),
    new Response(null, { status: 503 }),
    manifest({ Archwing: wing.entry }),
    Response.json(wing.body),
    manifest({ Archwing: replacement.entry }),
    new Response(null, { status: 500 }),
    Response.json({ ok: true, version: "invalid" }),
    new Response(null, { status: 404 }),
  );
  const poll = () => {
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    return start();
  };

  await start();
  await poll();
  expect(onLive.mock.calls).toEqual([[false]]);
  await poll();
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  await poll();
  await poll();
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  await poll();
  expect(onLive.mock.calls).toEqual([[false], [true], [false]]);
});

it("ignores a 304 without an applied index and goes live on a valid manifest with no changes", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  stubFetch(
    new Response(null, { status: 304 }),
    Response.json({ ok: true, version, categories: {} }),
  );
  await start();
  expect(onLive.mock.calls).toEqual([[false]]);
  vi.advanceTimersByTime(6 * 60 * 60 * 1000);
  await start();
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  expect(changed).not.toHaveBeenCalled();
  expect(fs.existsSync(indexFile())).toBe(false);
});

it.each([bundled, `${major + 1}.0.0`, null])(
  "reverts without downloading for entry version %s",
  async (candidate) => {
    seed(wing);
    applyCachedWfcdCategories();
    const request = stubFetch(
      manifest(candidate ? { Archwing: { ...replacement.entry, version: candidate } } : {}),
    );
    await start();
    expect(request).toHaveBeenCalledTimes(1);
    expect(getOverride("Archwing")).toBeNull();
    expect(fs.existsSync(wing.file())).toBe(false);
    expect(readIndex().categories).toEqual({});
    expect(changed).toHaveBeenCalledTimes(1);
  },
);

it("applies startup overrides without reading rows and prunes stale or missing files", () => {
  const request = stubFetch();
  seed(wing, melee);
  const index = readIndex();
  index.categories["Arch-Melee"].version = bundled;
  index.categories.Sentinels = { ...wing.entry, count: 12 };
  fs.writeFileSync(indexFile(), JSON.stringify(index));
  const reads = vi.spyOn(fs, "readFileSync");
  applyCachedWfcdCategories();
  expect(reads.mock.calls.map(([file]) => file)).toEqual([indexFile()]);
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(getOverride("Arch-Melee")).toBeNull();
  expect(getOverride("Sentinels")).toBeNull();
  expect(fs.existsSync(melee.file())).toBe(false);
  expect(readIndex().categories).toEqual({ Archwing: wing.entry });
  expect(request).not.toHaveBeenCalled();
});

it.each(["corrupt", "oversized"])("ignores a %s index", (kind) => {
  seed(wing);
  if (kind === "corrupt") fs.writeFileSync(indexFile(), "{");
  else fs.appendFileSync(indexFile(), " ".repeat(256 * 1024));
  applyCachedWfcdCategories();
  expect(getOverride("Archwing")).toBeNull();
});

it("skips a category this release does not know", async () => {
  const request = stubFetch(
    manifest({ Unknown: melee.entry, Archwing: wing.entry }),
    Response.json(wing.body),
  );
  await start();
  expect(request).toHaveBeenCalledTimes(2);
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(changed).toHaveBeenCalledTimes(1);
});

it.each([
  { Archwing: { ...wing.entry, count: 0 } },
  { Archwing: { ...wing.entry, hash: "invalid" } },
  { Archwing: { ...wing.entry, version: "invalid" } },
])("rejects the entire malformed manifest %j", async (categories) => {
  seed(melee);
  applyCachedWfcdCategories();
  const request = stubFetch(manifest(categories));
  await start();
  expect(request).toHaveBeenCalledTimes(1);
  expect(getOverride("Arch-Melee")?.file).toBe(melee.file());
  expect(readIndex().etag).toBe('"old"');
  expect(changed).not.toHaveBeenCalled();
});

it("writes only a changed ETag for matching categories", async () => {
  seed(wing);
  applyCachedWfcdCategories();
  const writes = watchIndexWrites();
  stubFetch(manifest({ Archwing: wing.entry }), manifest({ Archwing: wing.entry }));
  await start();
  stopWfcdFeedUpdates();
  await start();
  expect(writes()).toHaveLength(1);
  expect(readIndex().etag).toBe('"new"');
  expect(data.preloadWfcdCategory).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("negotiates gzip, stores the decoded rows and sends the manifest ETag on the next request", async () => {
  const requests: import("node:http").IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/v1/wfcd/manifest") {
      requests.push(req.headers);
      if (requests.length > 1) return res.writeHead(304).end();
      res.setHeader("ETag", '"compressed"');
      return res.end(
        JSON.stringify({ ok: true, version, publishedAt, categories: { Archwing: wing.entry } }),
      );
    }
    res.setHeader("Content-Encoding", "gzip");
    res.end(gzipSync(JSON.stringify(wing.body)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP address");
    vi.stubEnv("VITE_WFM_BACKEND_URL", `http://127.0.0.1:${address.port}`);
    await start();
    expect(fs.readFileSync(wing.file(), "utf8")).toBe(JSON.stringify(wing.body.rows));
    stopWfcdFeedUpdates();
    await start();
    expect(requests[0]["accept-encoding"]).toContain("gzip");
    expect(requests[0]["x-wfhelper-client"]).toContain("/9.9.9");
    expect(requests[1]["if-none-match"]).toBe('"compressed"');
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("keeps the old override and its file if the new index cannot be published", async () => {
  seed(wing);
  applyCachedWfcdCategories();
  const active = getOverride("Archwing");
  stubFetch(manifest({ Archwing: replacement.entry }), Response.json(replacement.body));
  const write = atomic.writeFileAtomicSync;
  vi.spyOn(atomic, "writeFileAtomicSync").mockImplementation((file, contents) => {
    if (file === indexFile()) throw new Error("Disk full");
    write(file, contents);
  });
  await start();
  expect(fs.existsSync(replacement.file())).toBe(true);
  expect(getOverride("Archwing")).toBe(active);
  expect(fs.existsSync(wing.file())).toBe(true);
  expect(readIndex().categories.Archwing).toEqual(wing.entry);
  expect(changed).not.toHaveBeenCalled();
});

it("retries a failed manifest after six hours and cancels the interval on stop", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  seed(wing);
  applyCachedWfcdCategories();
  const request = stubFetch(
    new Response(null, { status: 500 }),
    new Response(null, { status: 304 }),
  );
  const interval = 6 * 60 * 60 * 1000;
  await start();
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(request).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(changed).not.toHaveBeenCalled();
  stopWfcdFeedUpdates();
  await vi.advanceTimersByTimeAsync(interval);
  expect(request).toHaveBeenCalledTimes(2);
});

it("shares an in-flight refresh and suppresses the callback after stop", async () => {
  const request = stubFetch(manifest({ Archwing: wing.entry }), Response.json(wing.body));
  const first = start();
  expect(start()).toBe(first);
  stopWfcdFeedUpdates();
  await first;
  expect(request).toHaveBeenCalledTimes(2);
  expect(verify).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  expect(onLive.mock.calls).toEqual([[false]]);
});
