import fs from "node:fs";

import { app } from "electron";

import { asRecord } from "../config/shared/objectValidation";
import { withScope } from "./logger";

const log = withScope("vendorLive");

const MANIFEST_ROOT = "/Lotus/Types/Game/VendorManifests/";

/** Vendors whose rotation start the game keeps to itself; DE's vendor endpoint reports it. */
export const LIVE_VENDOR_MANIFESTS = [
  MANIFEST_ROOT + "Zariman/ZarimanCommisionsManifestArchimedean",
  MANIFEST_ROOT + "EntratiLabs/EntratiLabsCommisionsManifest",
  MANIFEST_ROOT + "EntratiLabs/EntratiLabVendorManifest",
] as const;

// One vendor answer is a few kilobytes; anything near this is not a vendor answer.
const MAX_VENDOR_RESPONSE_BYTES = 512 * 1024;

interface LiveVendorOffer {
  /** DE store path of the offer. */
  storeItem: string;
  /** When this offer leaves the vendor, in epoch ms, or null when absent. */
  expiryMs: number | null;
}

export interface LiveVendorStock {
  /** Manifest path the response answered for. */
  typeName: string;
  /** Vendor-level expiry in epoch ms, or null when absent. */
  expiryMs: number | null;
  /** Offers on sale when the response was read. */
  offers: LiveVendorOffer[];
  /** When the response was read, in epoch ms. */
  fetchedAt: number;
}

export type VendorGet = (
  url: string,
  headers: Record<string, string>,
  maxBytes: number,
) => Promise<{ statusCode: number; body: Buffer }>;

const stock = new Map<string, LiveVendorStock>();
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let fixturesLoaded = false;

/** The game's own request: the inventory auth query plus the manifest path. */
export function buildVendorInfoUrl(host: string, authz: string, manifest: string): string {
  if (!authz.startsWith("?") || authz.includes("#")) throw new Error("Malformed auth query");
  return `https://${host}/api/getVendorInfo.php${authz}&vendor=${encodeURIComponent(manifest)}`;
}

/** Reads a Mongo extended-JSON date (`{$date:{$numberLong:"..."}}` or `{$date:n}`). */
function mongoDateMs(value: unknown): number | null {
  const date = asRecord(value)?.$date;
  const raw = asRecord(date)?.$numberLong ?? date;
  const ms =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

/** Null for anything that is not a vendor answer for `manifest` carrying a usable expiry. */
export function parseVendorInfo(
  body: string,
  manifest: string,
  fetchedAt: number,
): LiveVendorStock | null {
  let root: Record<string, unknown> | null;
  try {
    root = asRecord(JSON.parse(body));
  } catch {
    return null;
  }
  // Open-source servers answer with VendorInfo; older captures name it Vendor.
  const info = asRecord(root?.VendorInfo) ?? asRecord(root?.Vendor);
  if (!info) return null;
  if (info.TypeName !== undefined && info.TypeName !== manifest) return null;
  const offers: LiveVendorOffer[] = [];
  for (const entry of Array.isArray(info.ItemManifest) ? info.ItemManifest : []) {
    const item = asRecord(entry);
    const storeItem = item?.StoreItem;
    if (typeof storeItem !== "string" || !storeItem.startsWith("/Lotus/")) continue;
    offers.push({ storeItem, expiryMs: mongoDateMs(item?.Expiry) });
  }
  const expiryMs = mongoDateMs(info.Expiry);
  if (expiryMs === null && !offers.some((offer) => offer.expiryMs !== null)) return null;
  return { typeName: manifest, expiryMs, offers, fetchedAt };
}

/** Earliest expiry the response carries, for the log line. */
function rotationEnd(entry: LiveVendorStock): number | null {
  const all = [entry.expiryMs, ...entry.offers.map((offer) => offer.expiryMs)];
  const known = all.filter((ms): ms is number => ms !== null);
  return known.length ? Math.min(...known) : null;
}

function shortName(manifest: string) {
  return manifest.slice(manifest.lastIndexOf("/") + 1);
}

function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch (err) {
      log.warn("Live vendor listener threw:", err instanceof Error ? err.message : String(err));
    }
  }
}

/**
 * Asks DE for the current stock of each live vendor, reusing the inventory's auth
 * and host. Runs at most once at a time and stops at the first refused request.
 * The URL carries the session, so neither it nor request errors are logged.
 */
export function refreshLiveVendors(
  authz: string,
  host: string,
  get: VendorGet,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (inFlight) return inFlight;
  const run = fetchAll(authz, host, get, isCurrent).finally(() => {
    if (inFlight === run) inFlight = null;
  });
  inFlight = run;
  return run;
}

async function fetchAll(
  authz: string,
  host: string,
  get: VendorGet,
  isCurrent: () => boolean,
): Promise<void> {
  const headers = { "User-Agent": "Mozilla/5.0", Accept: "application/json,*/*" };
  const fresh = new Map<string, LiveVendorStock>();
  let failure: string | null = null;
  for (const manifest of LIVE_VENDOR_MANIFESTS) {
    let res: { statusCode: number; body: Buffer };
    try {
      res = await get(
        buildVendorInfoUrl(host, authz, manifest),
        headers,
        MAX_VENDOR_RESPONSE_BYTES,
      );
    } catch {
      failure = "request failed";
      break;
    }
    if (!isCurrent()) return;
    if (res.statusCode !== 200) {
      failure = `HTTP ${res.statusCode}`;
      break;
    }
    const parsed = parseVendorInfo(res.body.toString("utf8"), manifest, Date.now());
    if (parsed) fresh.set(manifest, parsed);
    else failure ??= "HTTP 200, unexpected response";
  }
  if (!isCurrent()) return;

  const changed = stock.size > 0 || fresh.size > 0;
  stock.clear();
  for (const [manifest, entry] of fresh) stock.set(manifest, entry);
  if (fresh.size > 0) {
    const parts = [...fresh.values()].map((entry) => {
      const end = rotationEnd(entry);
      const until = end === null ? "unknown" : new Date(end).toISOString();
      return `${shortName(entry.typeName)} until ${until} (${entry.offers.length} offers)`;
    });
    log.info(`Live vendor stock: ${parts.join("; ")}`);
  }
  if (failure) log.warn(`Live vendor stock unavailable (${failure}); showing possible stock.`);
  if (changed) notify();
}

/** Dev-only stand-in for DE's answers, read once: `{ [manifest]: responseBody }`. */
function loadFixtures() {
  fixturesLoaded = true;
  const file = process.env.WFHELPER_VENDOR_FIXTURES;
  if (!file) return;
  if (app.isPackaged) {
    log.warn("WFHELPER_VENDOR_FIXTURES ignored in packaged build");
    return;
  }
  try {
    const fixtures = asRecord(JSON.parse(fs.readFileSync(file, "utf8"))) ?? {};
    for (const manifest of LIVE_VENDOR_MANIFESTS) {
      if (!(manifest in fixtures)) continue;
      const parsed = parseVendorInfo(JSON.stringify(fixtures[manifest]), manifest, Date.now());
      if (parsed) stock.set(manifest, parsed);
    }
    log.warn(`Serving live vendor stock from fixtures (${stock.size} vendors)`);
  } catch (err) {
    log.warn("Vendor fixtures unreadable:", err instanceof Error ? err.message : String(err));
  }
}

export function getLiveVendors(): ReadonlyMap<string, LiveVendorStock> {
  if (!fixturesLoaded) loadFixtures();
  return stock;
}

export function onLiveVendorsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetLiveVendorsForTest(): void {
  stock.clear();
  listeners.clear();
  inFlight = null;
  fixturesLoaded = false;
}
