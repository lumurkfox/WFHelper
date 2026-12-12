import fs from "node:fs";

import { writeFileAtomicSync } from "./atomicFile";
import {
  getWfcdCategoryOverride,
  preloadWfcdCategory,
  readWfcdVersion,
  setWfcdCategoryOverride,
} from "./bundledGameData";
import { withScope } from "./logger";
import { userDataPath } from "./userDataPath";
import { runWfcdVerifyWorker } from "./wfcdFeedVerify";
import { normalizeErrorMessage } from "../config/shared/errors";
import { withAbortTimeout } from "../config/shared/fetchWithTimeout";
import { asRecord } from "../config/shared/objectValidation";
import { readResponseBytes, readResponseText } from "../config/shared/readResponseText";
import {
  isWfcdFeedCategory,
  WFCD_FEED_CATEGORIES,
  WFCD_FEED_ROW_LIMITS,
  type WfcdFeedCategory,
} from "../config/shared/wfcdCategories";
import {
  compareWfcdVersions,
  isSameWfcdMajor,
  isWfcdVersion,
} from "../config/shared/wfcdRelicRules";

const log = withScope("wfcdFeedUpdate");
const CACHE = "wfcd-feed";
const INDEX_MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 60_000;
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

const API = "https://data.jsdelivr.com/v1/packages/npm/@wfcd/items";
const CDN = "https://cdn.jsdelivr.net/npm/@wfcd/items";
const HEADERS = { Accept: "application/json", "Accept-Encoding": "gzip, deflate, br" };
const RELEASE_AGE_MS = 24 * 60 * 60 * 1000;
const RELEASE_SETTLE_MS = 6 * 60 * 60 * 1000;
const RELEASE_SLACK_MS = 10 * 60 * 1000;
const RAW_MAX_BYTES = 32 * 1024 * 1024;

type CategoryEntries = Partial<Record<WfcdFeedCategory, { hash: string; count: number }>>;

interface FeedIndex {
  version: string | null;
  seenAt: number | null;
  pending: {
    version: string;
    seenAt: number;
    since: number;
    staged?: CategoryEntries;
    skipIfSuperseded?: true;
  } | null;
  failed?: { version: string; reason: string };
  categories: CategoryEntries;
}

type Listing = Record<WfcdFeedCategory, { hash: string; size: number }>;
let bundledListing: Listing | undefined;
let index: FeedIndex = { version: null, seenAt: null, pending: null, categories: {} };
let running: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;
let notify: (() => void) | null = null;
let notifyLive: ((live: boolean) => void) | undefined;

function reportLive(): void {
  try {
    notifyLive?.(index.version !== null);
  } catch (err) {
    log.error("WFCD feed state callback failed:", normalizeErrorMessage(err));
  }
}

function validHash(hash: unknown): hash is string {
  return (
    typeof hash === "string" &&
    /^[A-Za-z0-9+/]{43}=$/.test(hash) &&
    Buffer.from(hash, "base64").toString("base64") === hash
  );
}

function validSeenAt(seenAt: unknown): seenAt is number {
  return typeof seenAt === "number" && Number.isSafeInteger(seenAt) && Math.abs(seenAt) <= 8.64e15;
}

function qualifies(version: unknown): version is string {
  const bundled = readWfcdVersion();
  return (
    isWfcdVersion(version) &&
    isWfcdVersion(bundled) &&
    isSameWfcdMajor(version, bundled) &&
    compareWfcdVersions(version, bundled) > 0
  );
}

function categoryFile(category: WfcdFeedCategory, hash: string): string {
  return userDataPath(CACHE, `${category}.${Buffer.from(hash, "base64").toString("hex")}.json`);
}

function applyOverride(category: WfcdFeedCategory): void {
  const entry = index.categories[category];
  setWfcdCategoryOverride(
    category,
    entry && index.version
      ? {
          file: categoryFile(category, entry.hash),
          version: index.version,
          publishedAt: index.seenAt === null ? null : new Date(index.seenAt).toISOString(),
        }
      : null,
  );
}

function writeIndex(next: FeedIndex): void {
  fs.mkdirSync(userDataPath(CACHE), { recursive: true });
  writeFileAtomicSync(userDataPath(CACHE, "index.json"), JSON.stringify(next));
}

function removeCacheFile(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    log.warn("Cache cleanup failed:", normalizeErrorMessage(err));
  }
}

function categoryEntry(category: WfcdFeedCategory, raw: unknown) {
  const { hash, count } = asRecord(raw) ?? {};
  const { min, max } = WFCD_FEED_ROW_LIMITS[category];
  if (
    validHash(hash) &&
    typeof count === "number" &&
    Number.isInteger(count) &&
    count >= min &&
    count <= max
  )
    return { hash, count };
}

function removeUnusedFiles(entries: CategoryEntries | undefined, ...retained: CategoryEntries[]) {
  for (const category of WFCD_FEED_CATEGORIES) {
    const entry = entries?.[category];
    if (entry && !retained.some((keep) => keep[category]?.hash === entry.hash))
      removeCacheFile(categoryFile(category, entry.hash));
  }
}

export function applyCachedWfcdCategories(): void {
  const now = Date.now();
  index = { version: null, seenAt: null, pending: null, categories: {} };
  const file = userDataPath(CACHE, "index.json");
  try {
    if (fs.statSync(file).size > INDEX_MAX_BYTES) return;
    const doc = asRecord(JSON.parse(fs.readFileSync(file, "utf8")));
    const entries = asRecord(doc?.categories);
    if (!doc || !entries) throw new Error("Missing WFCD categories");
    const pending = asRecord(doc.pending);
    const resetPending =
      (typeof pending?.seenAt === "number" && pending.seenAt > now) ||
      (typeof pending?.since === "number" && pending.since > now);
    const pendingSeenAt = resetPending ? now : pending?.seenAt;
    if (pending && qualifies(pending.version) && validSeenAt(pendingSeenAt)) {
      const { version, since } = pending;
      const staged = asRecord(pending.staged);
      index.pending = {
        version,
        seenAt: pendingSeenAt,
        since: !resetPending && validSeenAt(since) ? since : pendingSeenAt,
      };
      if (pending.skipIfSuperseded === true) index.pending.skipIfSuperseded = true;
      if (staged) {
        const verified: CategoryEntries = {};
        for (const category of WFCD_FEED_CATEGORIES) {
          const entry = categoryEntry(category, staged[category]);
          if (entry) verified[category] = entry;
        }
        index.pending.staged = verified;
      }
    }
    const failed = asRecord(doc.failed);
    if (failed && qualifies(failed.version) && typeof failed.reason === "string")
      index.failed = { version: failed.version, reason: failed.reason };

    const categories: CategoryEntries = {};
    const files: string[] = [];
    for (const [category, raw] of Object.entries(entries)) {
      if (!isWfcdFeedCategory(category)) continue;
      const entry = categoryEntry(category, raw);
      if (!entry) throw new Error(`Invalid WFCD entry for ${category}`);
      categories[category] = entry;
      files.push(categoryFile(category, entry.hash));
    }
    // A missing file invalidates the release so it can be fetched again.
    if (
      qualifies(doc.version) &&
      files.every((source) => fs.statSync(source, { throwIfNoEntry: false })?.isFile())
    ) {
      const seenAt = validSeenAt(doc.seenAt) && doc.seenAt <= now ? doc.seenAt : null;
      index = { ...index, version: doc.version, seenAt, categories };
      WFCD_FEED_CATEGORIES.forEach(applyOverride);
      if ((resetPending && index.pending) || (typeof doc.seenAt === "number" && doc.seenAt > now))
        writeIndex(index);
    } else if ((resetPending && index.pending) || doc.version || files.length) {
      writeIndex(index);
      removeUnusedFiles(categories, index.pending?.staged ?? {});
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT")
      log.warn("Could not load WFCD index:", normalizeErrorMessage(err));
  }
}

async function request(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal, headers: HEADERS });
  if (response.status !== 200) throw new Error(`${url} HTTP ${response.status}`);
  return response;
}

function metadata(url: string, limit: number) {
  return withAbortTimeout(30_000, async (signal) =>
    asRecord(JSON.parse(await readResponseText(await request(url, signal), limit))),
  );
}

async function listing(version: string): Promise<Listing> {
  const doc = await metadata(`${API}@${version}?structure=flat`, 512 * 1024);
  if (!Array.isArray(doc?.files)) throw new Error("Missing WFCD listing");
  const files = doc.files.map(asRecord);
  const result = {} as Listing;
  for (const category of WFCD_FEED_CATEGORIES) {
    const { hash, size } = files.find((file) => file?.name === `/data/json/${category}.json`) ?? {};
    if (
      !validHash(hash) ||
      typeof size !== "number" ||
      !Number.isInteger(size) ||
      size <= 0 ||
      size > RAW_MAX_BYTES
    )
      throw new Error(`Missing or invalid listing for ${category}`);
    result[category] = { hash, size };
  }
  return result;
}

async function preloadAndNotify(changed: WfcdFeedCategory[]): Promise<void> {
  if (!changed.length) return;
  for (const [i, category] of changed.entries()) {
    if (i) await new Promise<void>((resolve) => setImmediate(resolve));
    preloadWfcdCategory(category);
  }
  try {
    notify?.();
  } catch (err) {
    log.error("Rebuild after WFCD update failed:", normalizeErrorMessage(err));
  }
}

async function refresh(verify: typeof runWfcdVerifyWorker): Promise<void> {
  const now = Date.now();
  let pending = index.pending;
  if (pending && (pending.since > now || pending.seenAt > now)) {
    pending = { ...pending, since: now, seenAt: now };
    const next = { ...index, pending };
    writeIndex(next);
    index = next;
    log.info(`Reset future WFCD timestamps for ${pending.version}`);
  }
  const bundled = readWfcdVersion();
  if (!isWfcdVersion(bundled)) return;
  const resolved = await metadata(`${API}/resolved?specifier=${bundled.split(".")[0]}`, 16 * 1024);
  const version = resolved?.version;
  if (!qualifies(version) || (index.version && compareWfcdVersions(version, index.version) <= 0))
    return;
  if (index.failed && compareWfcdVersions(version, index.failed.version) <= 0) return;

  if (
    pending &&
    now - pending.since >= RELEASE_AGE_MS - RELEASE_SLACK_MS &&
    now - pending.seenAt >= RELEASE_SETTLE_MS - RELEASE_SLACK_MS
  ) {
    if (pending.version === version) return applyPending(pending, null, bundled, verify);
    if (
      !pending.skipIfSuperseded &&
      compareWfcdVersions(version, pending.version) > 0 &&
      (!index.version || compareWfcdVersions(pending.version, index.version) > 0) &&
      (!index.failed || compareWfcdVersions(pending.version, index.failed.version) > 0)
    )
      return applyPending(pending, { version, seenAt: now, since: now }, bundled, verify);
  }

  // jsDelivr has no publish time. Persist the first sighting across restarts.
  if (pending?.version !== version) {
    const next: FeedIndex = {
      ...index,
      pending: { version, seenAt: now, since: pending?.since ?? now },
    };
    delete next.failed;
    writeIndex(next);
    index = next;
    if (pending) {
      log.info(`WFCD pending ${pending.version} replaced by ${version}`);
      removeUnusedFiles(pending.staged, index.categories);
    }
  }
}

async function applyPending(
  pending: NonNullable<FeedIndex["pending"]>,
  nextPending: FeedIndex["pending"],
  bundled: string,
  verify: typeof runWfcdVerifyWorker,
): Promise<void> {
  const { version, seenAt } = pending;
  const next: FeedIndex = { version, seenAt, pending: nextPending, categories: {} };
  const changed: WfcdFeedCategory[] = [];
  const staged: CategoryEntries = {};
  const downloaded: string[] = [];
  try {
    const files = await listing(version);
    if (WFCD_FEED_CATEGORIES.some((category) => !index.categories[category]))
      bundledListing ??= await listing(bundled);

    for (const category of WFCD_FEED_CATEGORIES) {
      const previous = index.categories[category];
      const { hash, size } = files[category];
      const active = getWfcdCategoryOverride(category);
      if (hash === bundledListing?.[category].hash) {
        if (active) changed.push(category);
      } else if (previous?.hash === hash && active) {
        next.categories[category] = previous;
      } else {
        const file = categoryFile(category, hash);
        const cached = pending.staged?.[category];
        if (cached?.hash === hash && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
          next.categories[category] = cached;
        } else {
          const url = `${CDN}@${version}/data/json/${category}.json`;
          const bytes = await withAbortTimeout(TIMEOUT_MS, async (signal) =>
            readResponseBytes(await request(url, signal), size),
          );
          const result = await verify(bytes, { category, hash, size, file }, TIMEOUT_MS);
          if (!result.ok) {
            const reason = `${category}: ${result.reason}`;
            if (!result.permanent) throw new Error(reason);
            const failed: FeedIndex = {
              ...index,
              pending: { version, seenAt: pending.seenAt, since: pending.since },
              failed: { version, reason },
            };
            writeIndex(failed);
            index = failed;
            removeUnusedFiles(pending.staged, index.categories);
            removeUnusedFiles(staged, index.categories);
            log.warn(`WFCD ${version} failed verification: ${reason}`);
            return;
          }
          log.info(`${category}: ${size} bytes, ${result.dropped} rows dropped`);
          downloaded.push(category);
          const entry = { hash, count: result.count };
          staged[category] = entry;
          next.categories[category] = entry;
        }
        changed.push(category);
      }
    }
    // Retire old files only after the complete index is durable.
    writeIndex(next);
  } catch (err) {
    if (nextPending || Object.keys(staged).length) {
      const verified = { ...pending.staged, ...staged };
      const retryPending = { ...pending, staged: verified };
      if (nextPending) retryPending.skipIfSuperseded = true;
      const retry = { ...index, pending: retryPending };
      try {
        writeIndex(retry);
      } catch (writeErr) {
        removeUnusedFiles(staged, index.categories, pending.staged ?? {});
        throw writeErr;
      }
      index = retry;
      removeUnusedFiles(pending.staged, index.categories, verified);
    }
    throw err;
  }
  const wasLive = index.version !== null;
  const previousCategories = index.categories;
  index = next;
  changed.forEach(applyOverride);
  removeUnusedFiles(previousCategories, index.categories);
  removeUnusedFiles(pending.staged, index.categories);
  log.info(`Applied WFCD ${version}, downloaded: ${downloaded.join(", ") || "none"}`);
  if (!wasLive) reportLive();
  await preloadAndNotify(changed);
}

export function startWfcdFeedUpdates(
  onChanged: () => void,
  verify = runWfcdVerifyWorker,
  onLive?: (live: boolean) => void,
): Promise<void> {
  notify = onChanged;
  if (timer) return running ?? Promise.resolve();
  bundledListing = undefined;
  notifyLive = onLive;
  function run(): Promise<void> {
    running ??= refresh(verify)
      .catch((err: unknown) => log.warn("WFCD update failed:", normalizeErrorMessage(err)))
      .finally(() => {
        running = null;
      });
    return running;
  }
  timer = setInterval(() => void run(), REFRESH_INTERVAL_MS);
  timer.unref();
  reportLive();
  return run();
}

export function stopWfcdFeedUpdates(): void {
  if (timer) clearInterval(timer);
  timer = null;
  notify = null;
  notifyLive = undefined;
}
