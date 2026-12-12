import fs from "node:fs";
import { app } from "electron";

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
import { BACKEND_URL, backendClientHeader } from "../config/shared/backendConfig";
import { normalizeErrorMessage } from "../config/shared/errors";
import { withAbortTimeout } from "../config/shared/fetchWithTimeout";
import { asRecord } from "../config/shared/objectValidation";
import { readResponseText } from "../config/shared/readResponseText";
import {
  isWfcdFeedCategory,
  WFCD_FEED_CATEGORIES,
  WFCD_FEED_CATEGORY_MAX_BYTES,
  WFCD_FEED_ROW_LIMITS,
  type WfcdFeedCategory,
  type WfcdFeedCategoryEntry,
} from "../config/shared/wfcdCategories";
import {
  compareWfcdVersions,
  isBoundedWfcdString,
  isSameWfcdMajor,
  isWfcdVersion,
} from "../config/shared/wfcdRelicRules";

const log = withScope("wfcdFeedUpdate");
const CACHE = "wfcd-feed";
const INDEX_MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 60_000;
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

type Entry = Omit<WfcdFeedCategoryEntry, "bytes">;
interface FeedIndex {
  etag: string | null;
  publishedAt: string | null;
  categories: Partial<Record<WfcdFeedCategory, Entry>>;
}

function emptyIndex(): FeedIndex {
  return { etag: null, publishedAt: null, categories: {} };
}

let index = emptyIndex();
let running: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;
let notify: (() => void) | null = null;
let live = false;
let notifyLive: ((live: boolean) => void) | undefined;

function reportLive(): void {
  try {
    notifyLive?.(live);
  } catch (err) {
    log.error("WFCD feed state callback failed:", normalizeErrorMessage(err));
  }
}

function setLive(next: boolean): void {
  if (live === next) return;
  live = next;
  reportLive();
}

function readIndexFields(doc: Record<string, unknown>, etag: unknown): FeedIndex {
  const entries = asRecord(doc.categories);
  if (!entries) throw new Error("Missing WFCD categories");
  const categories: FeedIndex["categories"] = {};
  for (const [category, raw] of Object.entries(entries)) {
    // A category added after this release is not ours to read.
    if (!isWfcdFeedCategory(category)) continue;
    const { hash, count, version } = asRecord(raw) ?? {};
    const { min, max } = WFCD_FEED_ROW_LIMITS[category];
    if (
      typeof hash !== "string" ||
      !/^[0-9a-f]{64}$/.test(hash) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < min ||
      count > max ||
      !isWfcdVersion(version)
    )
      throw new Error(`Invalid WFCD entry for ${category}`);
    categories[category] = { hash, count, version };
  }
  return {
    categories,
    etag: isBoundedWfcdString(etag) && /^[ -~]+$/.test(etag) ? etag : null,
    publishedAt: isBoundedWfcdString(doc.publishedAt) ? doc.publishedAt : null,
  };
}

function qualifies(version: string): boolean {
  const bundled = readWfcdVersion();
  return (
    isWfcdVersion(bundled) &&
    isSameWfcdMajor(version, bundled) &&
    compareWfcdVersions(version, bundled) > 0
  );
}

function categoryFile(category: WfcdFeedCategory, entry: Entry): string {
  return userDataPath(CACHE, `${category}.${entry.hash}.json`);
}

function applyOverride(category: WfcdFeedCategory): void {
  const entry = index.categories[category];
  setWfcdCategoryOverride(
    category,
    entry
      ? {
          file: categoryFile(category, entry),
          version: entry.version,
          publishedAt: index.publishedAt,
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

export function applyCachedWfcdCategories(): void {
  index = emptyIndex();
  live = false;
  const file = userDataPath(CACHE, "index.json");
  try {
    if (fs.statSync(file).size > INDEX_MAX_BYTES) return;
    const doc = asRecord(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!doc) return;
    index = readIndexFields(doc, doc.etag);
    live = true;
    const obsolete: string[] = [];
    for (const category of WFCD_FEED_CATEGORIES) {
      const entry = index.categories[category];
      if (!entry) continue;
      const source = categoryFile(category, entry);
      if (qualifies(entry.version) && fs.statSync(source, { throwIfNoEntry: false })?.isFile()) {
        applyOverride(category);
      } else {
        obsolete.push(source);
        delete index.categories[category];
      }
    }
    if (obsolete.length) {
      index.etag = null;
      writeIndex(index);
      obsolete.forEach(removeCacheFile);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT")
      log.warn("Could not load WFCD index:", normalizeErrorMessage(err));
  }
}

function routeUrl(): string {
  const base = (process.env.VITE_WFM_BACKEND_URL || BACKEND_URL || "").trim().replace(/\/+$/, "");
  return base ? `${base}/v1/wfcd` : "";
}

function headers(): Record<string, string> {
  return {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate, br",
    ...backendClientHeader(app.getVersion()),
  };
}

async function requestManifest(url: string): Promise<FeedIndex | 304 | 404> {
  const requestHeaders = headers();
  // A bad file may have been rejected lazily since startup. Allow a fresh download.
  if (
    index.etag &&
    WFCD_FEED_CATEGORIES.every((c) => !index.categories[c] || getWfcdCategoryOverride(c))
  ) {
    requestHeaders["If-None-Match"] = index.etag;
  }
  return withAbortTimeout(TIMEOUT_MS, async (signal) => {
    const response = await fetch(`${url}/manifest`, { signal, headers: requestHeaders });
    if (response.status === 304 || response.status === 404) return response.status;
    if (response.status !== 200) throw new Error(`Manifest HTTP ${response.status}`);
    const doc = asRecord(JSON.parse(await readResponseText(response, INDEX_MAX_BYTES)));
    if (doc?.ok !== true || !isWfcdVersion(doc.version)) throw new Error("Invalid WFCD manifest");
    return readIndexFields(doc, response.headers.get("etag"));
  });
}

async function download(
  url: string,
  category: WfcdFeedCategory,
  entry: Entry,
  verify: typeof runWfcdVerifyWorker,
): Promise<void> {
  const { hash, count } = entry;
  const job = { category, hash, count, file: categoryFile(category, entry) };
  const result = await withAbortTimeout(TIMEOUT_MS, async (signal) => {
    const response = await fetch(`${url}/${encodeURIComponent(category)}?h=${hash}`, {
      signal,
      headers: headers(),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return readResponseText(response, WFCD_FEED_CATEGORY_MAX_BYTES);
  }).then((text) => verify(text, job, TIMEOUT_MS));
  if (!result.ok) throw new Error(result.reason);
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
  const url = routeUrl();
  if (!url) return;
  const manifest = await requestManifest(url);
  // A 304 confirms the applied index and cannot make a fresh feed live.
  if (manifest === 304) return;
  if (manifest === 404) {
    const active = WFCD_FEED_CATEGORIES.filter(getWfcdCategoryOverride);
    index = emptyIndex();
    active.forEach(applyOverride);
    try {
      fs.rmSync(userDataPath(CACHE), { recursive: true, force: true });
    } catch (err) {
      log.warn("Could not clear WFCD cache:", normalizeErrorMessage(err));
    }
    setLive(false);
    return preloadAndNotify(active);
  }

  const next: FeedIndex = { ...manifest, categories: { ...index.categories } };
  const changed: WfcdFeedCategory[] = [];
  const obsolete: string[] = [];
  const staged: string[] = [];
  for (const category of WFCD_FEED_CATEGORIES) {
    const entry = manifest.categories[category];
    const previous = index.categories[category];
    const active = getWfcdCategoryOverride(category);
    if (entry && qualifies(entry.version)) {
      if (active && previous?.hash === entry.hash) continue;
      const file = categoryFile(category, entry);
      const unreferenced = previous?.hash !== entry.hash;
      const existed = fs.existsSync(file);
      try {
        await download(url, category, entry, verify);
      } catch (err) {
        log.warn(`Failed to update ${category}:`, normalizeErrorMessage(err));
        if (unreferenced && !existed) removeCacheFile(file);
        // Keep the published index and its ETag so the new manifest can be retried.
        staged.forEach(removeCacheFile);
        return;
      }
      if (unreferenced) staged.push(file);
      next.categories[category] = entry;
      changed.push(category);
    } else {
      delete next.categories[category];
      if (active) changed.push(category);
    }
    if (previous && previous.hash !== next.categories[category]?.hash)
      obsolete.push(categoryFile(category, previous));
  }
  if (!changed.length && !obsolete.length && next.etag === index.etag) {
    setLive(true);
    return;
  }
  // Publish the complete index before retiring any file referenced by the old one.
  writeIndex(next);
  index = next;
  changed.forEach(applyOverride);
  obsolete.forEach(removeCacheFile);
  setLive(true);
  await preloadAndNotify(changed);
}

export function startWfcdFeedUpdates(
  onChanged: () => void,
  verify = runWfcdVerifyWorker,
  onLive?: (live: boolean) => void,
): Promise<void> {
  notify = onChanged;
  if (timer) return running ?? Promise.resolve();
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
