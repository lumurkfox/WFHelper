import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  WFCD_FEED_ROW_LIMITS,
  WFCD_PROJECTION_VERSION,
  type WfcdFeedCategory,
  WFCD_FEED_CATEGORIES,
} from "../../config/shared/wfcdCategories";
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
const previous = `${major}.${minor}.${patch + 1}`;
const version = [major, minor, patch + 2].join(".");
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

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const releaseSlack = 10 * 60 * 1000;
const api = "https://data.jsdelivr.com/v1/packages/npm/@wfcd/items";
const resolveUrl = `${api}/resolved?specifier=${major}`;
const listingUrl = (v: string) => `${api}@${v}?structure=flat`;
const fileUrl = (v: string, category: string) =>
  `https://cdn.jsdelivr.net/npm/@wfcd/items@${v}/data/json/${category}.json`;
const digest = (text: string) => createHash("sha256").update(text).digest("base64");

function fixture(
  category: WfcdFeedCategory,
  name: string,
  count = WFCD_FEED_ROW_LIMITS[category].min,
) {
  const text = JSON.stringify(
    Array.from({ length: count }, (_, i) => ({ uniqueName: String(i), name })),
  );
  const hash = digest(text);
  return {
    category,
    text,
    entry: { hash, count, projection: WFCD_PROJECTION_VERSION },
    file: () => cache(`${category}.${Buffer.from(hash, "base64").toString("hex")}.json`),
  };
}

const wing = fixture("Archwing", "old");
const replacement = fixture("Archwing", "new");
const melee = fixture("Arch-Melee", "new");
const invalidMelee = fixture("Arch-Melee", "new", 0);
const relics = fixture("Relics", "live");
type Fixture = ReturnType<typeof fixture>;

function seed(
  fixtures: Fixture[] = [],
  applied: string | null = fixtures.length ? previous : null,
  candidate: string | null = version,
) {
  fs.mkdirSync(cache(""), { recursive: true });
  const categories = Object.fromEntries(
    fixtures.map((f) => {
      fs.writeFileSync(f.file(), f.text);
      return [f.category, f.entry];
    }),
  );
  const pending = candidate === null ? null : { version: candidate, seenAt: Date.now() - day };
  fs.writeFileSync(
    indexFile(),
    JSON.stringify({
      version: applied,
      bundled: applied === null ? null : bundled,
      pending,
      categories,
    }),
  );
}

function listing(...fixtures: Fixture[]) {
  return WFCD_FEED_CATEGORIES.map((category) => {
    const f = fixtures.find((item) => item.category === category);
    return {
      name: `/data/json/${category}.json`,
      hash: f?.entry.hash ?? digest(category),
      size: Buffer.byteLength(f?.text ?? category),
    };
  });
}

let resolved: string;
const routes = new Map<string, () => Response>();
const request = vi.fn(async (url: string, _init?: Parameters<typeof fetch>[1]) => {
  if (url === resolveUrl) return Response.json({ version: resolved });
  const respond = routes.get(url);
  if (!respond) throw new Error(`Unexpected request ${url}`);
  return respond();
});
const urls = () => request.mock.calls.map(([url]) => url);

function release(v: string, ...fixtures: Fixture[]) {
  routes.set(listingUrl(v), () => Response.json({ files: listing(...fixtures) }));
  for (const f of fixtures) routes.set(fileUrl(v, f.category), () => new Response(f.text));
}

function poll() {
  vi.advanceTimersByTime(day / 4);
  return start();
}

beforeEach(() => {
  state.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-feed-"));
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.stubGlobal("fetch", request);
  vi.spyOn(data, "preloadWfcdCategory");
  resolved = version;
  routes.clear();
  release(bundled);
  release(version, replacement);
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
  vi.useRealTimers();
  fs.rmSync(state.userData, { recursive: true, force: true });
});

it("records unchanged cached and bundled hashes without downloads or rebuilds", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  release(version, wing);
  await start();
  expect(urls()).toEqual([resolveUrl, listingUrl(version), listingUrl(bundled)]);
  expect(readIndex()).toEqual({
    version,
    bundled,
    seenAt: Date.now() - day,
    pending: null,
    categories: { Archwing: wing.entry },
  });
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(verify).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("downloads only the changed file and notifies once after preload", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  await start();
  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(bundled),
    fileUrl(version, "Archwing"),
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init?.headers).toEqual({
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate, br",
    });
  }
  expect(verify).toHaveBeenCalledOnce();
  const seenAt = Date.now() - day;
  expect(getOverride("Archwing")).toEqual({
    file: replacement.file(),
    version,
    publishedAt: new Date(seenAt).toISOString(),
  });
  expect(readIndex()).toEqual({
    version,
    bundled,
    seenAt,
    pending: null,
    categories: { Archwing: replacement.entry },
  });
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(data.preloadWfcdCategory).toHaveBeenCalledExactlyOnceWith("Archwing");
  expect(data.preloadWfcdCategory).toHaveBeenCalledBefore(changed);
  expect(changed).toHaveBeenCalledOnce();
});

it("skips a release that failed verification across restarts until a newer one resolves", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  const active = getOverride("Archwing");
  release(version, replacement, invalidMelee);
  const url = fileUrl(version, melee.category);
  await start();
  expect(urls().at(-1)).toBe(url);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(readIndex()).toMatchObject({
    version: previous,
    failed: { version, reason: "Arch-Melee: Invalid category or row count" },
  });
  expect(getOverride("Archwing")).toBe(active);
  expect(fs.existsSync(wing.file())).toBe(true);
  expect(fs.existsSync(replacement.file())).toBe(false);
  expect(fs.existsSync(invalidMelee.file())).toBe(false);
  expect(changed).not.toHaveBeenCalled();

  stopWfcdFeedUpdates();
  applyCachedWfcdCategories();
  request.mockClear();
  await start();
  expect(urls()).toEqual([resolveUrl]);
  expect(verify).toHaveBeenCalledTimes(2);

  resolved = `${major}.${minor}.${patch + 3}`;
  release(resolved, replacement, melee);
  await poll();
  expect(readIndex().failed).toBeUndefined();
  await poll();
  expect(urls()).toContain(listingUrl(resolved));
  expect(urls()).toContain(fileUrl(resolved, melee.category));
  expect(readIndex().version).toBe(resolved);
});

it("retries only the mismatched category when the same release resolves again", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  release(version, replacement, melee);
  const url = fileUrl(version, melee.category);
  routes.set(url, () => new Response(melee.text.replace("new", "bad")));
  await start();
  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(bundled),
    fileUrl(version, replacement.category),
    url,
  ]);
  expect(readIndex()).toMatchObject({
    version: previous,
    pending: { version, mismatches: 1, staged: { Archwing: replacement.entry } },
  });
  expect(readIndex().failed).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();

  release(version, replacement, melee);
  request.mockClear();
  await poll();
  expect(urls()).toEqual([resolveUrl, listingUrl(version), url]);
  expect(readIndex()).toMatchObject({
    version,
    pending: null,
    categories: { Archwing: replacement.entry, "Arch-Melee": melee.entry },
  });
  expect(changed).toHaveBeenCalledOnce();
});

it.each([
  ["SHA-256 mismatch", replacement.text.replace("new", "bad")],
  ["Size mismatch", replacement.text.slice(1)],
  ["Size mismatch", replacement.text + " "],
])("fails after three attempts with %s across a restart", async (reason, body) => {
  seed([wing]);
  applyCachedWfcdCategories();
  const url = fileUrl(version, replacement.category);
  routes.set(url, () => new Response(body));
  await start();
  expect(urls().filter((requested) => requested === url)).toHaveLength(1);
  expect(readIndex().pending.mismatches).toBe(1);
  expect(readIndex().failed).toBeUndefined();

  await poll();
  expect(urls().filter((requested) => requested === url)).toHaveLength(2);
  expect(readIndex().pending.mismatches).toBe(2);
  expect(readIndex().failed).toBeUndefined();

  stopWfcdFeedUpdates();
  applyCachedWfcdCategories();
  await start();
  expect(urls().filter((requested) => requested === url)).toHaveLength(3);
  expect(readIndex()).toMatchObject({
    version: previous,
    failed: { version, reason: `Archwing: ${reason}` },
  });
  expect(readIndex().pending.mismatches).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();

  request.mockClear();
  await poll();
  expect(urls()).toEqual([resolveUrl]);
});

it("counts a mismatch when applying the settled release ahead of a newer one", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  resolved = `${major}.${minor}.${patch + 3}`;
  const url = fileUrl(version, replacement.category);
  routes.set(url, () => new Response(replacement.text.replace("new", "bad")));
  await start();
  expect(urls().at(-1)).toBe(url);
  expect(readIndex().pending).toMatchObject({ version, mismatches: 1 });
  expect(readIndex().failed).toBeUndefined();

  stopWfcdFeedUpdates();
  applyCachedWfcdCategories();
  resolved = version;
  await start();
  expect(readIndex().pending.mismatches).toBe(2);
});

it.each([0, -1, 1.5, 3, "2", null])("drops a cached mismatch count of %j", async (mismatches) => {
  seed([wing]);
  const cached = readIndex();
  cached.seenAt = Date.now() + 1;
  cached.pending.mismatches = mismatches;
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  applyCachedWfcdCategories();
  expect(readIndex().pending.mismatches).toBeUndefined();

  routes.set(fileUrl(version, replacement.category), () => new Response(""));
  await start();
  expect(readIndex().pending.mismatches).toBe(1);
  expect(readIndex().failed).toBeUndefined();
});

it.each(["network error", "HTTP 500"])("reuses verified files after a %s", async (failure) => {
  seed([wing]);
  applyCachedWfcdCategories();
  const active = getOverride("Archwing");
  release(version, replacement, melee);
  const url = fileUrl(version, melee.category);
  routes.set(url, () => {
    if (failure === "network error") throw new Error("offline");
    return new Response(null, { status: 500 });
  });
  await start();
  expect(urls().at(-1)).toBe(url);
  expect(verify).toHaveBeenCalledOnce();
  expect(readIndex()).toMatchObject({
    version: previous,
    pending: { version, staged: { Archwing: replacement.entry } },
  });
  expect(readIndex().failed).toBeUndefined();
  expect(getOverride("Archwing")).toBe(active);
  expect(fs.readFileSync(replacement.file(), "utf8")).toBe(replacement.text);
  expect(changed).not.toHaveBeenCalled();
  expect(onLive.mock.calls).toEqual([[true]]);

  stopWfcdFeedUpdates();
  applyCachedWfcdCategories();
  release(version, replacement, melee);
  request.mockClear();
  await start();
  expect(urls()).toEqual([resolveUrl, listingUrl(version), listingUrl(bundled), url]);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(readIndex()).toMatchObject({
    version,
    pending: null,
    categories: { Archwing: replacement.entry, "Arch-Melee": melee.entry },
  });
  expect(getOverride("Archwing")?.file).toBe(replacement.file());
  expect(getOverride("Arch-Melee")?.file).toBe(melee.file());
  expect(changed).toHaveBeenCalledOnce();
  expect(vi.mocked(data.preloadWfcdCategory).mock.calls).toEqual([["Archwing"], ["Arch-Melee"]]);
});

it("retries a non-permanent verification failure and reuses verified files", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  release(version, replacement, melee);
  const url = fileUrl(version, melee.category);
  fs.mkdirSync(melee.file());
  await start();
  expect(urls().at(-1)).toBe(url);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(readIndex()).toMatchObject({
    version: previous,
    pending: { version, staged: { Archwing: replacement.entry } },
  });
  expect(readIndex().failed).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();

  fs.rmdirSync(melee.file());
  request.mockClear();
  await poll();
  expect(urls()).toEqual([resolveUrl, listingUrl(version), url]);
  expect(verify).toHaveBeenCalledTimes(3);
  expect(readIndex()).toMatchObject({ version, pending: null });
  expect(readIndex().failed).toBeUndefined();
  expect(changed).toHaveBeenCalledOnce();
});

it("keeps the applied index and files when index writes fail", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  const before = readIndex();
  const active = getOverride("Archwing");
  release(version, replacement, melee);
  const write = atomic.writeFileAtomicSync;
  const writes = vi.spyOn(atomic, "writeFileAtomicSync").mockImplementation((file, contents) => {
    if (file === indexFile()) throw new Error("Disk full");
    write(file, contents);
  });
  await start();
  expect(writes).toHaveBeenCalledWith(replacement.file(), replacement.text);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(readIndex()).toEqual(before);
  expect(getOverride("Archwing")).toBe(active);
  expect(fs.readFileSync(wing.file(), "utf8")).toBe(wing.text);
  expect(fs.existsSync(replacement.file())).toBe(false);
  expect(fs.existsSync(melee.file())).toBe(false);
  expect(changed).not.toHaveBeenCalled();
  expect(onLive.mock.calls).toEqual([[true]]);
  writes.mockRestore();
  await poll();
  expect(readIndex().version).toBe(version);
  expect(changed).toHaveBeenCalledOnce();
  expect(vi.mocked(data.preloadWfcdCategory).mock.calls).toEqual([["Archwing"], ["Arch-Melee"]]);
});

it.each([bundled, `${major + 1}.0.0`, version, "invalid"])(
  "ignores resolved version %s before listing",
  async (candidate) => {
    resolved = candidate;
    if (candidate === version) seed([wing], version, candidate);
    else seed();
    applyCachedWfcdCategories();
    const before = readIndex();
    await start();
    expect(urls()).toEqual([resolveUrl]);
    expect(readIndex()).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
  },
);

it("applies a lower release across a restart and downloads only the changed category", async () => {
  seed([replacement, melee], version, null);
  applyCachedWfcdCategories();
  resolved = previous;
  release(previous, wing, melee);
  const seenAt = Date.now();
  await start();
  await poll();
  expect(readIndex()).toMatchObject({
    version,
    pending: { version: previous, seenAt, since: seenAt },
  });

  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + 12 * hour);
  applyCachedWfcdCategories();
  await start();
  await poll();
  expect(urls()).toEqual(Array(4).fill(resolveUrl));
  request.mockClear();
  await poll();

  expect(Date.now()).toBe(seenAt + day);
  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(previous),
    listingUrl(bundled),
    fileUrl(previous, wing.category),
  ]);
  expect(readIndex()).toEqual({
    version: previous,
    bundled,
    seenAt,
    pending: null,
    categories: { Archwing: wing.entry, "Arch-Melee": melee.entry },
  });
  expect(getOverride(wing.category)?.file).toBe(wing.file());
  expect(getOverride(melee.category)?.file).toBe(melee.file());
  expect(changed).toHaveBeenCalledOnce();
});

it("reverts to the bundle after it resolves for 24 hours across a restart", async () => {
  seed([wing, melee], version, null);
  applyCachedWfcdCategories();
  resolved = bundled;
  const seenAt = Date.now();
  await start();
  expect(readIndex()).toMatchObject({
    version,
    pending: { version: bundled, seenAt, since: seenAt },
  });

  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + 18 * hour);
  applyCachedWfcdCategories();
  await start();
  expect(getOverride(wing.category)?.file).toBe(wing.file());
  expect(getOverride(melee.category)?.file).toBe(melee.file());
  expect(changed).not.toHaveBeenCalled();

  await poll();
  expect(readIndex()).toEqual({
    version: null,
    bundled: null,
    seenAt: null,
    pending: null,
    categories: {},
  });
  expect(WFCD_FEED_CATEGORIES.every((category) => getOverride(category) === null)).toBe(true);
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(fs.existsSync(melee.file())).toBe(false);
  expect(onLive.mock.calls).toEqual([[true], [true], [false]]);
  expect(data.preloadWfcdCategory).toHaveBeenCalledBefore(changed);
  expect(changed).toHaveBeenCalledOnce();
  expect(urls()).toEqual(Array(3).fill(resolveUrl));
});

it("drops a lower pending version when the applied version resolves again", async () => {
  seed([wing], version, null);
  applyCachedWfcdCategories();
  const active = getOverride(wing.category);
  const before = readIndex();
  resolved = previous;
  await start();
  expect(readIndex().pending).toMatchObject({ version: previous });

  resolved = version;
  await poll();
  expect(readIndex()).toEqual({ ...before, seenAt: null });
  expect(getOverride(wing.category)).toBe(active);
  expect(urls()).toEqual([resolveUrl, resolveUrl]);
  expect(changed).not.toHaveBeenCalled();
});

it.each(["forward", "downward"])(
  "repairs rejected Relics when the applied version resolves with a %s pending version",
  async (direction) => {
    const candidate = direction === "forward" ? `${major}.${minor}.${patch + 3}` : previous;
    seed([wing, relics], version, candidate);
    const cached = readIndex();
    const now = Date.now();
    cached.pending = {
      ...cached.pending,
      seenAt: now,
      since: now,
      staged: { Relics: relics.entry },
      mismatches: 1,
    };
    fs.writeFileSync(indexFile(), JSON.stringify(cached));
    applyCachedWfcdCategories();
    const activeWing = getOverride(wing.category);
    resolved = candidate;
    await start();

    fs.truncateSync(relics.file(), 1);
    data.preloadWfcdCategory(relics.category);
    expect(getOverride(relics.category)).toBeNull();
    resolved = version;
    release(version, wing, relics);
    request.mockClear();
    await poll();

    expect(urls()).toEqual([resolveUrl, listingUrl(version), fileUrl(version, relics.category)]);
    expect(verify).toHaveBeenCalledOnce();
    expect(getOverride(wing.category)).toBe(activeWing);
    expect(getOverride(relics.category)?.file).toBe(relics.file());
    expect(JSON.parse(fs.readFileSync(relics.file(), "utf8"))).toHaveLength(relics.entry.count);
    expect(readIndex().pending).toEqual(direction === "forward" ? cached.pending : null);
    expect(changed).toHaveBeenCalledOnce();
    expect(onLive.mock.calls).toEqual([[true], [false], [true]]);
  },
);

it("reports only live state changes across refreshes", async () => {
  seed([relics], version, null);
  applyCachedWfcdCategories();
  await start();
  await poll();
  await poll();

  expect(onLive.mock.calls).toEqual([[true]]);
  expect(urls()).toEqual([resolveUrl, resolveUrl, resolveUrl]);

  fs.truncateSync(relics.file(), 1);
  data.preloadWfcdCategory(relics.category);
  request.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
  await poll();
  await poll();
  expect(onLive.mock.calls).toEqual([[true], [false]]);
});

it.each(["fetch error", "mismatch"])(
  "keeps the index intact and retries after a repair %s",
  async (failure) => {
    seed([wing, relics]);
    const { seenAt } = readIndex().pending;
    applyCachedWfcdCategories();
    resolved = previous;
    await start();

    for (const f of [wing, relics]) {
      fs.truncateSync(f.file(), 1);
      data.preloadWfcdCategory(f.category);
      expect(getOverride(f.category)).toBeNull();
    }
    const before = fs.readFileSync(indexFile());
    release(previous, wing, relics);
    const url = fileUrl(previous, relics.category);
    routes.set(url, () =>
      failure === "fetch error" ? new Response(null, { status: 500 }) : new Response("[]"),
    );
    await poll();

    expect(urls().at(-1)).toBe(url);
    expect(fs.readFileSync(indexFile())).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
    expect(onLive.mock.calls).toEqual([[true], [false]]);

    release(previous, wing, relics);
    await poll();
    expect(getOverride(relics.category)?.file).toBe(relics.file());
    expect(readIndex().pending).toEqual({ version, seenAt, since: seenAt });
    expect(changed).toHaveBeenCalledOnce();
    expect(onLive.mock.calls).toEqual([[true], [false], [true]]);
  },
);

it("persists clearing a higher failed marker before retrying a lower release", async () => {
  seed([replacement], version, previous);
  const cached = readIndex();
  cached.failed = { version: `${major}.${minor}.${patch + 3}`, reason: "Invalid category" };
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  applyCachedWfcdCategories();
  resolved = previous;
  routes.set(listingUrl(previous), () => new Response(null, { status: 500 }));
  await start();
  expect(urls()).toEqual([resolveUrl, listingUrl(previous)]);
  expect(readIndex().failed).toBeUndefined();
  expect(readIndex()).toMatchObject({ version, pending: { version: previous } });

  release(previous, wing);
  await poll();
  expect(readIndex()).toMatchObject({ version: previous, pending: null });
  expect(getOverride(wing.category)?.file).toBe(wing.file());
  expect(changed).toHaveBeenCalledOnce();
});

it("replaces a settled rollback when a version above the applied one resolves", async () => {
  seed([wing], version, previous);
  applyCachedWfcdCategories();
  const seenAt = Date.now();
  resolved = `${major}.${minor}.${patch + 3}`;
  await start();
  expect(readIndex()).toMatchObject({
    version,
    pending: { version: resolved, seenAt, since: seenAt - day },
  });
  expect(urls()).toEqual([resolveUrl]);
  expect(changed).not.toHaveBeenCalled();
});

it("goes live without a rebuild when every hash matches the bundle", async () => {
  seed();
  applyCachedWfcdCategories();
  release(version);
  await start();
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  expect(readIndex()).toEqual({
    version,
    bundled,
    seenAt: Date.now() - day,
    pending: null,
    categories: {},
  });
  expect(verify).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("honors the release age and its tolerance across restarts", async () => {
  const seenAt = Date.now();
  await start();
  expect(readIndex()).toEqual({
    version: null,
    bundled: null,
    seenAt: null,
    pending: { version, seenAt, since: seenAt },
    categories: {},
  });
  expect(urls()).toEqual([resolveUrl]);
  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + day - releaseSlack - 1);
  applyCachedWfcdCategories();
  await start();
  expect(urls()).toEqual([resolveUrl, resolveUrl]);
  expect(readIndex().pending.seenAt).toBe(seenAt);
  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + day - releaseSlack);
  await start();
  expect(readIndex().version).toBe(version);
  expect(changed).toHaveBeenCalledOnce();
  expect(onLive.mock.calls).toEqual([[false], [false], [false], [true]]);
});

it("applies on the 24-hour tick when the startup resolve takes longer", async () => {
  const seenAt = Date.now();
  const delay = 5;
  request.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(delay);
    return Response.json({ version: resolved });
  });
  await start();
  expect(readIndex().pending).toEqual({ version, seenAt, since: seenAt });

  vi.advanceTimersByTime(day / 4 - delay);
  await start();
  await poll();
  await poll();
  expect(urls()).toEqual(Array(4).fill(resolveUrl));

  await poll();
  expect(Date.now()).toBe(seenAt + day);
  expect(readIndex()).toMatchObject({ version, seenAt, pending: null });
  expect(changed).toHaveBeenCalledOnce();
});

it("resets future cached timestamps and applies the pending release 24 hours after load", async () => {
  const loadedAt = Date.now();
  const future = loadedAt + 365 * day;
  seed([wing]);
  const cached = readIndex();
  cached.seenAt = future;
  cached.pending.since = future;
  cached.pending.seenAt = future;
  fs.writeFileSync(indexFile(), JSON.stringify(cached));

  applyCachedWfcdCategories();
  expect(getOverride("Archwing")?.publishedAt).toBeNull();
  expect(readIndex()).toMatchObject({
    version: previous,
    seenAt: null,
    pending: { version, since: loadedAt, seenAt: loadedAt },
  });
  await start();
  for (let i = 0; i < 3; i++) await poll();
  expect(urls()).toEqual(Array(4).fill(resolveUrl));

  await poll();
  expect(Date.now()).toBe(loadedAt + day);
  expect(readIndex()).toMatchObject({ version, seenAt: loadedAt, pending: null });
});

it("persists reset pending timestamps before resolving after a clock rollback", async () => {
  await start();
  const now = Date.now() - 365 * day;
  vi.setSystemTime(now - day / 4);
  request.mockRejectedValueOnce(new Error("offline"));
  await poll();
  expect(readIndex().pending).toEqual({ version, since: now, seenAt: now });
  expect(urls()).toEqual([resolveUrl, resolveUrl]);

  for (let i = 0; i < 4; i++) await poll();
  expect(readIndex()).toMatchObject({ version, seenAt: now, pending: null });
});

it("uses the first sighting as the override date after applying and reloading", async () => {
  const seenAt = Date.now();
  await start();
  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + day);
  await start();
  const publishedAt = new Date(seenAt).toISOString();
  expect(getOverride("Archwing")?.publishedAt).toBe(publishedAt);
  stopWfcdFeedUpdates();
  data.setWfcdCategoryOverride("Archwing", null);
  applyCachedWfcdCategories();
  expect(getOverride("Archwing")?.publishedAt).toBe(publishedAt);
});

it("applies settled releases in order when each daily launch finds a newer patch", async () => {
  const firstSeenAt = Date.now();
  const latest = `${major}.${minor}.${patch + 3}`;
  resolved = previous;
  release(previous, wing);
  await start();
  expect(readIndex()).toMatchObject({
    version: null,
    pending: { version: previous, seenAt: firstSeenAt, since: firstSeenAt },
  });
  expect(urls()).toEqual([resolveUrl]);

  stopWfcdFeedUpdates();
  const secondSeenAt = firstSeenAt + day;
  vi.setSystemTime(secondSeenAt);
  resolved = version;
  applyCachedWfcdCategories();
  request.mockClear();
  const writes = vi.spyOn(atomic, "writeFileAtomicSync");
  await start();
  const secondIndex = {
    version: previous,
    bundled,
    seenAt: firstSeenAt,
    pending: { version, seenAt: secondSeenAt, since: secondSeenAt },
    categories: { Archwing: wing.entry },
  };
  expect(readIndex()).toEqual(secondIndex);
  expect(writes.mock.calls.filter(([file]) => file === indexFile())).toHaveLength(1);
  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(previous),
    listingUrl(bundled),
    fileUrl(previous, wing.category),
  ]);

  stopWfcdFeedUpdates();
  const thirdSeenAt = secondSeenAt + day;
  vi.setSystemTime(thirdSeenAt);
  resolved = latest;
  applyCachedWfcdCategories();
  request.mockClear();
  await start();
  expect(readIndex()).toEqual({
    version,
    bundled,
    seenAt: secondSeenAt,
    pending: { version: latest, seenAt: thirdSeenAt, since: thirdSeenAt },
    categories: { Archwing: replacement.entry },
  });
  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(bundled),
    fileUrl(version, replacement.category),
  ]);
  expect(getOverride("Archwing")?.version).toBe(version);
});

it.each(["transient", "permanent"])(
  "records the newer release on the next launch after a %s pinned apply failure",
  async (failure) => {
    seed([wing]);
    applyCachedWfcdCategories();
    const since = Date.now() - day;
    const latest = `${major}.${minor}.${patch + 3}`;
    resolved = latest;
    release(version, replacement, failure === "transient" ? melee : invalidMelee);
    const url = fileUrl(version, melee.category);
    if (failure === "transient") routes.set(url, () => new Response(null, { status: 500 }));
    await start();
    expect(urls().at(-1)).toBe(url);
    expect(readIndex()).toMatchObject({ version: previous, pending: { version, since } });
    if (failure === "transient") {
      expect(readIndex().pending.staged).toEqual({ Archwing: replacement.entry });
      expect(readIndex().failed).toBeUndefined();
    } else {
      expect(readIndex().failed).toEqual({
        version,
        reason: "Arch-Melee: Invalid category or row count",
      });
    }

    stopWfcdFeedUpdates();
    applyCachedWfcdCategories();
    request.mockClear();
    release(latest, replacement);
    const seenAt = Date.now();
    await start();
    expect(urls()).toEqual([resolveUrl]);
    expect(readIndex()).toMatchObject({
      version: previous,
      pending: { version: latest, seenAt, since },
    });
    expect(readIndex().failed).toBeUndefined();
    expect(fs.existsSync(replacement.file())).toBe(false);

    await poll();
    expect(readIndex()).toMatchObject({ version: latest, pending: null });
  },
);

it("replaces a pending release before it settles and keeps the first sighting", async () => {
  const since = Date.now();
  resolved = previous;
  await start();
  stopWfcdFeedUpdates();
  vi.setSystemTime(since + 20 * hour);
  resolved = version;
  await start();
  stopWfcdFeedUpdates();
  vi.setSystemTime(since + day);
  const unsettled = `${major}.${minor}.${patch + 3}`;
  resolved = unsettled;
  release(unsettled, replacement);
  const seenAt = Date.now();
  await start();
  stopWfcdFeedUpdates();
  vi.setSystemTime(seenAt + 6 * hour - releaseSlack - 1);
  await start();
  expect(readIndex().version).toBeNull();
  expect(readIndex().pending).toEqual({ version: unsettled, seenAt, since });
  expect(urls()).toEqual(Array(4).fill(resolveUrl));
  stopWfcdFeedUpdates();
  const nextSeenAt = seenAt + 6 * hour - releaseSlack;
  vi.setSystemTime(nextSeenAt);
  resolved = `${major}.${minor}.${patch + 4}`;
  await start();
  expect(readIndex()).toMatchObject({
    version: unsettled,
    pending: { version: resolved, seenAt: nextSeenAt, since: nextSeenAt },
  });
  expect(getOverride("Archwing")?.publishedAt).toBe(new Date(seenAt).toISOString());
});

it("replaces a pending release with a lower resolved version and keeps since", async () => {
  const since = Date.now();
  await start();
  resolved = previous;
  release(resolved, replacement);
  await poll();
  const seenAt = Date.now();
  expect(readIndex().pending).toEqual({ version: previous, seenAt, since });
  expect(urls()).toEqual([resolveUrl, resolveUrl]);

  for (let i = 0; i < 3; i++) await poll();
  expect(readIndex()).toMatchObject({ version: previous, seenAt, pending: null });
  expect(urls()).toContain(fileUrl(previous, replacement.category));
});

it.each([undefined, "invalid"])("uses seenAt when pending since is %s", async (since) => {
  seed([wing]);
  const cached = readIndex();
  const seenAt = cached.pending.seenAt;
  const eligibleAt = seenAt + day - releaseSlack;
  vi.setSystemTime(eligibleAt - 1);
  // A future applied timestamp makes the loader persist the normalized index.
  cached.seenAt = eligibleAt;
  cached.pending.since = since;
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  applyCachedWfcdCategories();
  expect(readIndex().pending).toEqual({ version, seenAt, since: seenAt });

  await start();
  expect(readIndex().version).toBe(previous);
  expect(urls()).toEqual([resolveUrl]);
  stopWfcdFeedUpdates();

  vi.setSystemTime(eligibleAt);
  await start();
  expect(readIndex()).toMatchObject({ version, seenAt, pending: null });
  expect(getOverride("Archwing")?.publishedAt).toBe(new Date(seenAt).toISOString());
});

it("applies startup overrides for an unchanged bundle reading only the index", () => {
  seed([wing]);
  const reads = vi.spyOn(fs, "readFileSync");
  applyCachedWfcdCategories();
  expect(reads.mock.calls.map(([file]) => file)).toEqual([indexFile()]);
  expect(getOverride("Archwing")).toEqual({
    version: previous,
    file: wing.file(),
    publishedAt: null,
  });
  expect(request).not.toHaveBeenCalled();
});

it("reconciles a cached release after the bundled version changes", async () => {
  seed([wing], version, null);
  release(bundled, melee);
  release(previous);
  release(version, wing, melee);
  vi.spyOn(data, "readWfcdVersion").mockReturnValue(previous);
  const before = fs.readFileSync(indexFile());
  const reads = vi.spyOn(fs, "readFileSync");

  applyCachedWfcdCategories();

  expect(reads.mock.calls.map(([file]) => file)).toEqual([indexFile()]);
  reads.mockRestore();
  expect(fs.readFileSync(indexFile())).toEqual(before);
  expect(fs.existsSync(wing.file())).toBe(true);
  expect(getOverride(wing.category)).toBeNull();
  expect(request).not.toHaveBeenCalled();

  await start();

  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(previous),
    fileUrl(version, melee.category),
  ]);
  expect(verify).toHaveBeenCalledOnce();
  expect(getOverride(wing.category)?.file).toBe(wing.file());
  expect(getOverride(melee.category)?.file).toBe(melee.file());
  expect(readIndex()).toMatchObject({
    version,
    bundled: previous,
    categories: { Archwing: wing.entry, "Arch-Melee": melee.entry },
  });
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  expect(changed).toHaveBeenCalledOnce();
});

it("reconciles an index without a bundled version once", async () => {
  seed([wing], version, null);
  const cached = readIndex();
  cached.bundled = undefined;
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  release(bundled, wing);
  release(version, wing);

  applyCachedWfcdCategories();
  expect(getOverride(wing.category)).toBeNull();
  await start();

  expect(urls()).toEqual([resolveUrl, listingUrl(version), listingUrl(bundled)]);
  expect(verify).not.toHaveBeenCalled();
  expect(readIndex()).toEqual({ ...cached, bundled, seenAt: null, categories: {} });
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(onLive.mock.calls).toEqual([[false], [true]]);
  expect(changed).toHaveBeenCalledOnce();

  const before = fs.readFileSync(indexFile());
  request.mockClear();
  await poll();
  expect(urls()).toEqual([resolveUrl]);
  expect(fs.readFileSync(indexFile())).toEqual(before);
  expect(changed).toHaveBeenCalledOnce();
});

it("drops a release that fails reconcile verification and applies a newer pending release", async () => {
  const candidate = `${major}.${minor}.${patch + 4}`;
  seed([wing, relics], version, candidate);
  const cached = readIndex();
  resolved = `${major}.${minor}.${patch + 3}`;
  cached.pending.since = cached.pending.seenAt;
  cached.pending.staged = { Archwing: wing.entry };
  cached.failed = { version: resolved, reason: "Invalid category or row count" };
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  vi.spyOn(data, "readWfcdVersion").mockReturnValue(previous);
  release(previous);
  release(version, wing, invalidMelee, relics);
  release(candidate, wing);
  applyCachedWfcdCategories();

  await start();

  expect(readIndex()).toEqual({
    version: null,
    bundled: null,
    seenAt: null,
    pending: cached.pending,
    failed: cached.failed,
    categories: {},
  });
  expect(fs.readdirSync(cache("")).sort()).toEqual([path.basename(wing.file()), "index.json"]);
  expect(WFCD_FEED_CATEGORIES.map(getOverride)).toEqual(WFCD_FEED_CATEGORIES.map(() => null));
  expect(onLive.mock.calls).toEqual([[false]]);
  expect(changed).not.toHaveBeenCalled();

  resolved = candidate;
  request.mockClear();
  await poll();

  expect(urls()).toEqual([resolveUrl, listingUrl(candidate)]);
  expect(readIndex()).toEqual({
    version: candidate,
    bundled: previous,
    seenAt: cached.pending.seenAt,
    pending: null,
    categories: { Archwing: wing.entry },
  });
  expect(getOverride(wing.category)?.file).toBe(wing.file());
  expect(onLive.mock.calls).toEqual([[false], [true]]);
});

it("applies a settled pending release in the same refresh as a reconcile listing error", async () => {
  const all = WFCD_FEED_CATEGORIES.map((category) => fixture(category, "old"));
  const candidate = `${major}.${minor}.${patch + 3}`;
  seed(all, version, candidate);
  vi.spyOn(data, "readWfcdVersion").mockReturnValue(previous);
  release(previous, wing);
  routes.set(listingUrl(version), () => new Response(null, { status: 500 }));
  release(candidate, wing, melee);
  applyCachedWfcdCategories();

  resolved = candidate;
  await start();

  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(candidate),
    listingUrl(previous),
    fileUrl(candidate, melee.category),
  ]);
  expect(readIndex()).toMatchObject({
    version: candidate,
    bundled: previous,
    pending: null,
    categories: { "Arch-Melee": melee.entry },
  });
  expect(getOverride(wing.category)).toBeNull();
  expect(getOverride(melee.category)?.file).toBe(melee.file());
  expect(onLive.mock.calls).toEqual([[false], [true]]);

  request.mockClear();
  await poll();

  expect(urls()).toEqual([resolveUrl]);
  expect(onLive.mock.calls).toEqual([[false], [true]]);
});

it("keeps the index byte-identical after a reconcile mismatch and retries next refresh", async () => {
  const candidate = `${major}.${minor}.${patch + 3}`;
  seed([wing], version, candidate);
  const cached = readIndex();
  cached.pending.since = cached.pending.seenAt;
  cached.pending.mismatches = 2;
  fs.writeFileSync(indexFile(), JSON.stringify(cached));
  vi.spyOn(data, "readWfcdVersion").mockReturnValue(previous);
  release(previous);
  release(version, wing, melee);
  routes.set(fileUrl(version, melee.category), () => new Response("[]"));
  release(candidate, replacement);
  const before = fs.readFileSync(indexFile());
  applyCachedWfcdCategories();

  await start();

  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(previous),
    fileUrl(version, melee.category),
  ]);
  expect(fs.readFileSync(indexFile())).toEqual(before);
  expect(fs.existsSync(wing.file())).toBe(true);
  expect(getOverride(wing.category)).toBeNull();
  expect(getOverride(melee.category)).toBeNull();
  expect(onLive.mock.calls).toEqual([[false]]);
  expect(changed).not.toHaveBeenCalled();

  resolved = candidate;
  request.mockClear();
  await poll();

  expect(urls()).toEqual([
    resolveUrl,
    listingUrl(version),
    listingUrl(previous),
    fileUrl(version, melee.category),
    listingUrl(candidate),
    fileUrl(candidate, replacement.category),
  ]);
  expect(readIndex()).toMatchObject({ version: candidate, bundled: previous, pending: null });
  expect(getOverride(wing.category)?.file).toBe(replacement.file());
  expect(onLive.mock.calls).toEqual([[false], [true]]);
});

it.each(["bundled", "missing file"])("drops an unusable cached release on startup: %s", (kind) => {
  seed([wing, melee], kind === "bundled" ? bundled : previous);
  if (kind === "missing file") fs.rmSync(melee.file());
  applyCachedWfcdCategories();
  expect(getOverride("Archwing")).toBeNull();
  expect(readIndex()).toMatchObject({ version: null, categories: {} });
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it("skips the bundled listing for a complete cache", async () => {
  const all = WFCD_FEED_CATEGORIES.map((category) => fixture(category, "cached"));
  seed(all);
  applyCachedWfcdCategories();
  release(version, ...all);
  await start();
  expect(urls()).toEqual([resolveUrl, listingUrl(version)]);
  expect(readIndex().version).toBe(version);
  expect(changed).not.toHaveBeenCalled();
});

it("reuses the bundled listing and drops an override that returns to bundled content", async () => {
  resolved = previous;
  seed([], null, previous);
  applyCachedWfcdCategories();
  release(previous, wing);
  await start();
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  resolved = version;
  release(version);
  for (let i = 0; i < 5; i++) await poll();
  expect(urls().filter((url) => url === listingUrl(bundled))).toHaveLength(1);
  expect(verify).toHaveBeenCalledOnce();
  expect(getOverride("Archwing")).toBeNull();
  expect(fs.existsSync(wing.file())).toBe(false);
  expect(readIndex()).toEqual({
    version,
    bundled,
    seenAt: Date.now() - day,
    pending: null,
    categories: {},
  });
  expect(changed).toHaveBeenCalledTimes(2);
  expect(onLive.mock.calls).toEqual([[false], [true]]);
});

it("keeps the last live copy offline and cancels polling on stop", async () => {
  seed([wing]);
  applyCachedWfcdCategories();
  const before = readIndex();
  request.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
  await start();
  vi.advanceTimersByTime(day / 4 - 1);
  expect(request).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  await start();
  stopWfcdFeedUpdates();
  vi.advanceTimersByTime(day);
  expect(request).toHaveBeenCalledTimes(2);
  expect(readIndex()).toEqual(before);
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(fs.existsSync(wing.file())).toBe(true);
  expect(onLive.mock.calls).toEqual([[true]]);
  expect(changed).not.toHaveBeenCalled();
});

it("shares an in-flight refresh and suppresses callbacks after stop", async () => {
  seed();
  applyCachedWfcdCategories();
  const first = start();
  expect(start()).toBe(first);
  stopWfcdFeedUpdates();
  await first;
  expect(verify).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
  expect(onLive.mock.calls).toEqual([[false]]);
});

it.each(["missing category", "oversized file"])(
  "rejects a listing with a %s before downloading",
  async (kind) => {
    seed();
    applyCachedWfcdCategories();
    const files = listing(replacement);
    if (kind === "missing category") files.pop();
    else files[0].size = 32 * 1024 * 1024 + 1;
    routes.set(listingUrl(version), () => Response.json({ files }));
    await start();
    expect(urls()).toEqual([resolveUrl, listingUrl(version)]);
    expect(readIndex().version).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  },
);

// Cached before the projection was versioned: the file lacks fields trimmed away back then.
function seedLegacyCache(applied: string | null = previous, candidate: string | null = version) {
  seed([wing], applied, candidate);
  fs.writeFileSync(wing.file(), JSON.stringify([{ uniqueName: "0", name: "old-projection" }]));
  const doc = readIndex();
  doc.categories = { Archwing: { hash: wing.entry.hash, count: wing.entry.count } };
  fs.writeFileSync(indexFile(), JSON.stringify(doc));
}

it("falls back to the bundled category for a cache trimmed with an older projection", () => {
  seedLegacyCache();
  applyCachedWfcdCategories();
  expect(getOverride("Archwing")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("downloads and trims again a legacy cached category whose upstream hash is unchanged", async () => {
  seedLegacyCache();
  applyCachedWfcdCategories();
  release(version, wing);
  await start();
  expect(urls()).toContain(fileUrl(version, "Archwing"));
  expect(verify).toHaveBeenCalledOnce();
  expect(readIndex()).toMatchObject({ version, categories: { Archwing: wing.entry } });
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(fs.readFileSync(wing.file(), "utf8")).toBe(wing.text);
  expect(changed).toHaveBeenCalledOnce();
});

it("repairs a legacy cached category when the applied version resolves again", async () => {
  resolved = previous;
  seedLegacyCache(previous, null);
  applyCachedWfcdCategories();
  expect(getOverride("Archwing")).toBeNull();
  release(previous, wing);
  await start();
  expect(urls()).toContain(fileUrl(previous, "Archwing"));
  expect(readIndex().categories).toEqual({ Archwing: wing.entry });
  expect(getOverride("Archwing")?.file).toBe(wing.file());
  expect(fs.readFileSync(wing.file(), "utf8")).toBe(wing.text);
});

it("ignores a staged category written with an older projection", async () => {
  seed([], null, version);
  const doc = readIndex();
  doc.pending.staged = { Archwing: { hash: wing.entry.hash, count: wing.entry.count } };
  fs.writeFileSync(indexFile(), JSON.stringify(doc));
  fs.writeFileSync(wing.file(), JSON.stringify([{ uniqueName: "0", name: "old-projection" }]));
  applyCachedWfcdCategories();
  release(version, wing);
  await poll();
  expect(urls()).toContain(fileUrl(version, "Archwing"));
  expect(fs.readFileSync(wing.file(), "utf8")).toBe(wing.text);
});
