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
  WFCD_PROJECTION_VERSION,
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
const MISMATCH_LIMIT = 3;

interface CategoryEntry {
  hash: string;
  count: number;
  /** WFCD_PROJECTION_VERSION the file was trimmed with; absent on entries from older builds. */
  projection?: number;
}

type CategoryEntries = Partial<Record<WfcdFeedCategory, CategoryEntry>>;

/** A file trimmed with an older projection lacks fields the app reads now. */
function usableEntry(entry: CategoryEntry | undefined): entry is CategoryEntry {
  return entry?.projection === WFCD_PROJECTION_VERSION;
}

interface FeedIndex {
  version: string | null;
  bundled: string | null;
  seenAt: number | null;
  pending: {
    version: string;
    seenAt: number;
    since: number;
    staged?: CategoryEntries;
    mismatches?: number;
    skipIfSuperseded?: true;
  } | null;
  failed?: { version: string; reason: string };
  categories: CategoryEntries;
}

type Listing = Record<WfcdFeedCategory, { hash: string; size: number }>;
let bundledListing: Listing | undefined;
let index: FeedIndex = {
  version: null,
  bundled: null,
  seenAt: null,
  pending: null,
  categories: {},
};
let reconciling = false;
let running: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;
let notify: (() => void) | null = null;
let notifyLive: ((live: boolean) => void) | undefined;
let lastReportedLive: boolean | undefined;

function reportLive(): void {
  const live =
    !reconciling &&
    index.version !== null &&
    (!index.categories.Relics || getWfcdCategoryOverride("Relics") !== null);
  if (lastReportedLive === live) return;
  lastReportedLive = live;
  try {
    notifyLive?.(live);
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

function qualifies(version: unknown, applied: string | null = null): version is string {
  const bundled = readWfcdVersion();
  return (
    isWfcdVersion(version) &&
    isWfcdVersion(bundled) &&
    isSameWfcdMajor(version, bundled) &&
    (compareWfcdVersions(version, bundled) > 0 ||
      (applied !== null && compareWfcdVersions(version, applied) < 0))
  );
}

function categoryFile(category: WfcdFeedCategory, hash: string): string {
  return userDataPath(CACHE, `${category}.${Buffer.from(hash, "base64").toString("hex")}.json`);
}

function applyOverride(category: WfcdFeedCategory): void {
  const entry = index.categories[category];
  setWfcdCategoryOverride(
    category,
    usableEntry(entry) && index.version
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

function categoryEntry(category: WfcdFeedCategory, raw: unknown): CategoryEntry | undefined {
  const { hash, count, projection } = asRecord(raw) ?? {};
  const { min, max } = WFCD_FEED_ROW_LIMITS[category];
  if (
    validHash(hash) &&
    typeof count === "number" &&
    Number.isInteger(count) &&
    count >= min &&
    count <= max
  )
    return typeof projection === "number" && Number.isInteger(projection)
      ? { hash, count, projection }
      : { hash, count };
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
  index = { version: null, bundled: null, seenAt: null, pending: null, categories: {} };
  reconciling = false;
  const file = userDataPath(CACHE, "index.json");
  try {
    if (fs.statSync(file).size > INDEX_MAX_BYTES) return;
    const doc = asRecord(JSON.parse(fs.readFileSync(file, "utf8")));
    const entries = asRecord(doc?.categories);
    if (!doc || !entries) throw new Error("Missing WFCD categories");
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
    const applied =
      qualifies(doc.version) &&
      files.every((source) => fs.statSync(source, { throwIfNoEntry: false })?.isFile())
        ? doc.version
        : null;
    const pending = asRecord(doc.pending);
    const resetPending =
      (typeof pending?.seenAt === "number" && pending.seenAt > now) ||
      (typeof pending?.since === "number" && pending.since > now);
    const pendingSeenAt = resetPending ? now : pending?.seenAt;
    if (pending && qualifies(pending.version, applied) && validSeenAt(pendingSeenAt)) {
      const { version, since, mismatches } = pending;
      const staged = asRecord(pending.staged);
      index.pending = {
        version,
        seenAt: pendingSeenAt,
        since: !resetPending && validSeenAt(since) ? since : pendingSeenAt,
      };
      if (
        typeof mismatches === "number" &&
        Number.isInteger(mismatches) &&
        mismatches >= 1 &&
        mismatches < MISMATCH_LIMIT
      )
        index.pending.mismatches = mismatches;
      if (pending.skipIfSuperseded === true) index.pending.skipIfSuperseded = true;
      if (staged) {
        const verified: CategoryEntries = {};
        for (const category of WFCD_FEED_CATEGORIES) {
          const entry = categoryEntry(category, staged[category]);
          // A stale staged file is downloaded again when the release is applied.
          if (usableEntry(entry)) verified[category] = entry;
        }
        index.pending.staged = verified;
      }
    }
    const failed = asRecord(doc.failed);
    if (failed && qualifies(failed.version) && typeof failed.reason === "string")
      index.failed = { version: failed.version, reason: failed.reason };

    if (applied !== null) {
      const seenAt = validSeenAt(doc.seenAt) && doc.seenAt <= now ? doc.seenAt : null;
      const bundled = isWfcdVersion(doc.bundled) ? doc.bundled : null;
      index = { ...index, version: applied, bundled, seenAt, categories };
      reconciling = bundled !== readWfcdVersion();
      if (reconciling) {
        for (const category of WFCD_FEED_CATEGORIES) {
          if (getWfcdCategoryOverride(category)) setWfcdCategoryOverride(category, null);
        }
        return;
      }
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

async function preloadAndNotify(changed: readonly WfcdFeedCategory[]): Promise<void> {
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

function resetFuturePending(now: number): void {
  const pending = index.pending;
  if (pending && (pending.since > now || pending.seenAt > now)) {
    const next = { ...index, pending: { ...pending, since: now, seenAt: now } };
    writeIndex(next);
    index = next;
    log.info(`Reset future WFCD timestamps for ${pending.version}`);
  }
}

async function refresh(verify: typeof runWfcdVerifyWorker): Promise<void> {
  const now = Date.now();
  if (!reconciling) resetFuturePending(now);
  const bundled = readWfcdVersion();
  if (!isWfcdVersion(bundled)) return;
  const resolved = await metadata(`${API}/resolved?specifier=${bundled.split(".")[0]}`, 16 * 1024);
  const version = resolved?.version;
  if (!isWfcdVersion(version) || !isSameWfcdMajor(version, bundled)) return;
  if (reconciling && index.version !== null) {
    try {
      await applyPending(
        { version: index.version, reconcile: true },
        index.pending,
        bundled,
        verify,
      );
    } catch (err) {
      log.warn("WFCD reconcile failed:", normalizeErrorMessage(err));
    }
    if (!reconciling) resetFuturePending(now);
  }
  const pending = index.pending;
  const applied = index.version ?? bundled;
  const order = compareWfcdVersions(version, applied);
  if (order === 0) {
    if (pending && compareWfcdVersions(pending.version, applied) < 0) {
      const next = { ...index, pending: null };
      writeIndex(next);
      index = next;
      removeUnusedFiles(pending.staged, index.categories);
    }
    if (
      !reconciling &&
      index.version !== null &&
      WFCD_FEED_CATEGORIES.some(
        (category) => index.categories[category] && !getWfcdCategoryOverride(category),
      )
    ) {
      reportLive();
      log.info(`Repairing WFCD ${index.version}`);
      await applyPending({ version: index.version, repair: true }, index.pending, bundled, verify);
    }
  }
  if (index.failed) {
    const order = compareWfcdVersions(version, index.failed.version);
    if (order === 0) return;
    if (order < 0) {
      const next = { ...index };
      delete next.failed;
      writeIndex(next);
      index = next;
    }
  }

  if (order === 0 || (index.version === null && order < 0)) return;

  if (
    pending &&
    now - pending.since >= RELEASE_AGE_MS - RELEASE_SLACK_MS &&
    now - pending.seenAt >= RELEASE_SETTLE_MS - RELEASE_SLACK_MS
  ) {
    if (pending.version === version) return applyPending(pending, null, bundled, verify);
    if (
      !pending.skipIfSuperseded &&
      compareWfcdVersions(version, pending.version) > 0 &&
      compareWfcdVersions(pending.version, applied) > 0 &&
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
  target:
    | NonNullable<FeedIndex["pending"]>
    | { version: string; repair: true }
    | { version: string; reconcile: true },
  nextPending: FeedIndex["pending"],
  bundled: string,
  verify: typeof runWfcdVerifyWorker,
): Promise<void> {
  const { version } = target;
  const reconcile = "reconcile" in target;
  const pending = reconcile || "repair" in target ? null : target;
  if (pending && compareWfcdVersions(version, bundled) <= 0) {
    const next: FeedIndex = {
      version: null,
      bundled: null,
      seenAt: null,
      pending: null,
      categories: {},
    };
    writeIndex(next);
    const previousCategories = index.categories;
    const changed = WFCD_FEED_CATEGORIES.filter((category) => getWfcdCategoryOverride(category));
    index = next;
    reconciling = false;
    changed.forEach(applyOverride);
    removeUnusedFiles(previousCategories);
    removeUnusedFiles(pending.staged);
    log.info(`Reverted WFCD to the bundled ${bundled}`);
    reportLive();
    if (changed.length) await preloadAndNotify(changed);
    return;
  }
  const diffAgainstBundle = reconcile || pending !== null;
  const next: FeedIndex = {
    ...index,
    version,
    bundled,
    seenAt: pending ? pending.seenAt : index.seenAt,
    pending: nextPending,
    categories: diffAgainstBundle ? {} : { ...index.categories },
  };
  if (pending) delete next.failed;
  const changed: WfcdFeedCategory[] = [];
  const staged: CategoryEntries = {};
  const downloaded: string[] = [];
  let mismatches: number | undefined;
  try {
    const files = await listing(version);
    if (reconcile) bundledListing = await listing(bundled);
    else if (
      pending &&
      (reconciling || WFCD_FEED_CATEGORIES.some((category) => !index.categories[category]))
    )
      bundledListing ??= await listing(bundled);

    for (const category of WFCD_FEED_CATEGORIES) {
      const previous = index.categories[category];
      const { hash, size } = files[category];
      const active = getWfcdCategoryOverride(category);
      if (!diffAgainstBundle && (!previous || active)) continue;
      if (diffAgainstBundle && hash === bundledListing?.[category].hash) {
        if (active) changed.push(category);
      } else if (!reconcile && usableEntry(previous) && previous.hash === hash && active) {
        next.categories[category] = previous;
      } else {
        const file = categoryFile(category, hash);
        const cached = reconcile ? previous : pending?.staged?.[category];
        if (
          usableEntry(cached) &&
          cached.hash === hash &&
          fs.statSync(file, { throwIfNoEntry: false })?.isFile()
        ) {
          next.categories[category] = cached;
        } else {
          const url = `${CDN}@${version}/data/json/${category}.json`;
          const bytes = await withAbortTimeout(TIMEOUT_MS, async (signal) => {
            const response = await request(url, signal);
            return readResponseBytes(response, size).catch((err: unknown) => {
              if (err instanceof RangeError && err.message === "response body exceeds limit")
                return null;
              throw err;
            });
          });
          const result: Awaited<ReturnType<typeof verify>> =
            bytes === null
              ? { ok: false, reason: "Size mismatch", mismatch: true }
              : await verify(bytes, { category, hash, size, file }, TIMEOUT_MS);
          if (!result.ok) {
            const reason = `${category}: ${result.reason}`;
            if (reconcile && result.permanent && !result.mismatch) {
              const dropped: FeedIndex = {
                ...index,
                version: null,
                bundled: null,
                seenAt: null,
                categories: {},
              };
              writeIndex(dropped);
              const retained = index.pending?.staged ?? {};
              removeUnusedFiles(index.categories, retained);
              removeUnusedFiles(staged, retained);
              index = dropped;
              reconciling = false;
              log.warn(`Dropped WFCD ${version} after reconcile failed verification: ${reason}`);
              return;
            }
            if (!pending) throw new Error(reason);
            if (result.mismatch) {
              const count = (pending.mismatches ?? 0) + 1;
              log.warn(`WFCD ${version} mismatch ${count}/${MISMATCH_LIMIT}: ${reason}`);
              if (count < MISMATCH_LIMIT) {
                mismatches = count;
                throw new Error(reason);
              }
            } else if (!result.permanent) {
              throw new Error(reason);
            }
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
          const entry = { hash, count: result.count, projection: WFCD_PROJECTION_VERSION };
          staged[category] = entry;
          next.categories[category] = entry;
        }
        changed.push(category);
      }
    }
    // Retire old files only after the complete index is durable.
    writeIndex(next);
  } catch (err) {
    if (!pending) {
      removeUnusedFiles(staged, index.categories, index.pending?.staged ?? {});
      throw err;
    }
    if (nextPending || mismatches !== undefined || Object.keys(staged).length) {
      const verified = { ...pending.staged, ...staged };
      const retryPending = { ...pending, staged: verified };
      if (mismatches !== undefined) retryPending.mismatches = mismatches;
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
    if (mismatches !== undefined) return;
    throw err;
  }
  const previousCategories = index.categories;
  index = next;
  changed.forEach(applyOverride);
  if (diffAgainstBundle) reconciling = false;
  removeUnusedFiles(previousCategories, index.categories, index.pending?.staged ?? {});
  removeUnusedFiles(pending?.staged, index.categories);
  log.info(`Applied WFCD ${version}, downloaded: ${downloaded.join(", ") || "none"}`);
  reportLive();
  if (changed.length || reconcile) await preloadAndNotify(changed);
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
  lastReportedLive = undefined;
  function run(): Promise<void> {
    running ??= refresh(verify)
      .catch((err: unknown) => log.warn("WFCD update failed:", normalizeErrorMessage(err)))
      .finally(() => {
        reportLive();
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
