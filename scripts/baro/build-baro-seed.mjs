#!/usr/bin/env node
// Fetches Warframe Wiki Module:Baro/data and builds src/data/baroHistorySeed.json
// containing regular Baro Ki'Teer visits from 2025-01-01 through 2026-10-01
// (before the Cloudflare Worker began recording live visits on 2026-10-02).
// TennoCon relay visits and BaroTreasureBox / Void Surplus are excluded.

import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Items from "@wfcd/items";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUTPUT_PATH = join(REPO_ROOT, "src", "data", "baroHistorySeed.json");
const WIKI_API =
  "https://wiki.warframe.com/api.php?action=query&titles=Module:Baro/data&prop=revisions&rvprop=content&format=json";

const START_DATE = "2025-01-01";
const END_DATE_EXCLUSIVE = "2026-10-02";
const HOUR_MS = 3_600_000;
const VISIT_DURATION_MS = 48 * HOUR_MS;

const SKIP_NAMES = new Set(["Void Surplus", "Baro Treasure Box"]);

// Explicit Wiki-name -> canonical item name or /Lotus/... uniqueName overrides.
const ALIASES = new Map([
  ["10 x Ki'Teer Fireworks", "Ki'Teer Fireworks"],
  ["5 x Corrupted Bombard Specter", "Corrupted Bombard Specter"],
  ["5 x Corrupted Heavy Gunner Specter", "Corrupted Heavy Gunner Specter"],
  ["Prisma Latron Shoulder Plate (Left)", "Prisma Latron Shoulder Plate"],
  ["Axi A2 Relic", "/Lotus/Types/Game/Projections/T4VoidProjectionPBronze"],
  ["Axi A5 Relic", "/Lotus/Types/Game/Projections/T4VoidProjectionMagNovaVaultBBronze"],
  ["Axi M5 Relic", "/Lotus/Types/Game/Projections/T4VoidProjectionBaroAkmagnusPrimeBronze"],
  ["Axi V8 Relic", "/Lotus/Types/Game/Projections/T4VoidProjectionVoltOdonataPrimeBronze"],
  ["Neo O1 Relic", "/Lotus/Types/Game/Projections/T3VoidProjectionVoltOdonataPrimeBronze"],
  ["3 Day Affinity Booster", "/Lotus/Types/Boosters/AffinityBooster"],
  ["3 Day Credit Booster", "/Lotus/Types/Boosters/CreditBooster"],
  ["3 Day Resource Booster", "/Lotus/Types/Boosters/ResourceAmountBooster"],
  ["3 Day Resource Drop Chance Booster", "/Lotus/Types/Boosters/ResourceDropChanceBooster"],
  ["3 Day Mod Drop Chance Booster", "/Lotus/Types/Boosters/ModDropChanceBooster"],
]);

function storeItemPath(path) {
  return path.replace(/^\/Lotus\/StoreItems\//, "/Lotus/");
}

function normalizeName(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ");
}

function isUsDstForBaroFriday(year, month1, day) {
  // Baro arrives at 9:00 AM America/New_York on Fridays.
  // Second Sunday in March (month 3) through first Sunday in November (month 11) is EDT (UTC-4).
  const marchFirstDow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const secondSundayMarch = 1 + ((7 - marchFirstDow) % 7) + 7;
  const novFirstDow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstSundayNov = 1 + ((7 - novFirstDow) % 7);

  if (month1 < 3 || month1 > 11) return false;
  if (month1 > 3 && month1 < 11) return true;
  if (month1 === 3) return day >= secondSundayMarch;
  return day < firstSundayNov;
}

function baroActivationMs(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const hourUtc = isUsDstForBaroFriday(y, m, d) ? 13 : 14;
  return Date.UTC(y, m - 1, d, hourUtc, 0, 0);
}

function buildItemLookup() {
  const items = new Items({ category: ["All"] });
  const candidates = new Map();

  const score = (item, wantBlueprint) => {
    let s = 0;
    const un = item.uniqueName || "";
    if (!un.startsWith("/Lotus/StoreItems/")) s += 10;
    if (wantBlueprint) {
      if (un.includes("Blueprint")) s += 5;
    } else if (!un.includes("Blueprint")) {
      s += 5;
    }
    if (
      item.category === "Mods" ||
      item.category === "Primary" ||
      item.category === "Secondary" ||
      item.category === "Melee" ||
      item.category === "Arch-Gun" ||
      item.category === "Arch-Melee" ||
      item.category === "Sentinels"
    ) {
      s += 3;
    }
    return s;
  };

  for (const item of items) {
    if (!item?.name || typeof item.uniqueName !== "string") continue;
    if (!item.uniqueName.startsWith("/Lotus/")) continue;
    const canonical = storeItemPath(item.uniqueName);
    if (canonical.includes("BaroTreasureBox")) continue;

    const key = normalizeName(item.name);
    const list = candidates.get(key);
    if (list) list.push({ uniqueName: canonical, raw: item });
    else candidates.set(key, [{ uniqueName: canonical, raw: item }]);
  }

  return (wikiName) => {
    const alias = ALIASES.get(wikiName);
    if (alias && alias.startsWith("/Lotus/")) return storeItemPath(alias);
    const targetName = alias ?? wikiName;
    const key = normalizeName(targetName);
    const wantBlueprint = /\bblueprint$/i.test(targetName);
    let matches = candidates.get(key);

    if (!matches && wantBlueprint) {
      matches = candidates.get(normalizeName(targetName.replace(/\s+blueprint$/i, "")));
    }
    if (!matches || matches.length === 0) return null;

    matches.sort((a, b) => score(b.raw, wantBlueprint) - score(a.raw, wantBlueprint));
    return matches[0].uniqueName;
  };
}

function extractDateList(block, fieldName) {
  const re = new RegExp(`\\b${fieldName}\\s*=\\s*\\{([^}]*)\\}`, "m");
  const match = re.exec(block);
  if (!match) return [];
  const dates = [];
  const dateRe = /"(\d{4}-\d{2}-\d{2})"/g;
  let m;
  while ((m = dateRe.exec(match[1])) !== null) {
    dates.push(m[1]);
  }
  return dates;
}

function parseNumberField(block, fieldName) {
  const re = new RegExp(`\\b${fieldName}\\s*=\\s*(\\d+)`, "m");
  const match = re.exec(block);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isSafeInteger(val) && val >= 0 ? val : null;
}

function parseStringField(block, fieldName) {
  const re = new RegExp(`\\b${fieldName}\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"`, "m");
  const match = re.exec(block);
  return match ? match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\") : null;
}

function parseModuleItems(lua) {
  const marker = '["Items"] = {';
  const startIdx = lua.indexOf(marker);
  if (startIdx < 0) throw new Error('Could not locate ["Items"] = { in Module:Baro/data');

  const body = lua.slice(startIdx + marker.length);
  const entryHeaderRe = /^\t\t\["((?:\\.|[^"\\])*)"\]\s*=\s*\{/gm;
  const headers = [];
  let match;
  while ((match = entryHeaderRe.exec(body)) !== null) {
    headers.push({
      key: match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\"),
      start: match.index + match[0].length,
      headerStart: match.index,
    });
  }

  const parsed = [];
  for (let i = 0; i < headers.length; i += 1) {
    const end = i + 1 < headers.length ? headers[i + 1].headerStart : body.length;
    const block = body.slice(headers[i].start, end);
    const name = parseStringField(block, "Name") ?? headers[i].key;
    const ducats = parseNumberField(block, "DucatCost");
    const credits = parseNumberField(block, "CreditCost");
    const offeringDates = extractDateList(block, "OfferingDates");
    const tennoConDates = new Set(extractDateList(block, "TennoConOfferingDates"));
    parsed.push({ name, ducats, credits, offeringDates, tennoConDates });
  }
  return parsed;
}

async function main() {
  const response = await fetch(WIKI_API, {
    headers: { "User-Agent": "WFHelper-baro-seed/1.0" },
  });
  if (!response.ok) throw new Error(`Wiki API HTTP ${response.status}`);
  const payload = await response.json();
  const pages = payload?.query?.pages ?? {};
  const page = Object.values(pages)[0];
  const lua = page?.revisions?.[0]?.["*"];
  if (typeof lua !== "string" || !lua.includes('["Items"]')) {
    throw new Error("Module:Baro/data content missing or unrecognized");
  }

  const resolveUniqueName = buildItemLookup();
  const items = parseModuleItems(lua);

  // Collect all TennoCon dates across all items so none slip through.
  const globalTennoConDates = new Set();
  for (const item of items) {
    for (const d of item.tennoConDates) globalTennoConDates.add(d);
  }

  const visitsByDate = new Map();
  const unmapped = new Set();
  let mappedEntries = 0;

  for (const item of items) {
    if (SKIP_NAMES.has(item.name)) continue;
    const relevantDates = item.offeringDates.filter(
      (d) => d >= START_DATE && d < END_DATE_EXCLUSIVE && !globalTennoConDates.has(d),
    );
    if (relevantDates.length === 0) continue;

    const uniqueName = resolveUniqueName(item.name);
    if (!uniqueName || uniqueName.includes("BaroTreasureBox")) {
      unmapped.add(item.name);
      continue;
    }

    for (const date of relevantDates) {
      let bucket = visitsByDate.get(date);
      if (!bucket) {
        bucket = new Map();
        visitsByDate.set(date, bucket);
      }
      if (!bucket.has(uniqueName)) {
        bucket.set(uniqueName, {
          uniqueName,
          ducats: item.ducats,
          credits: item.credits,
        });
        mappedEntries += 1;
      }
    }
  }

  const datesSortedAsc = [...visitsByDate.keys()].sort();
  const visits = [];
  const lastSeenMap = new Map();

  for (const date of datesSortedAsc) {
    const activation = baroActivationMs(date);
    const expiry = activation + VISIT_DURATION_MS;
    const id = `d${activation}`;
    const visitItems = [...visitsByDate.get(date).values()].sort((a, b) =>
      a.uniqueName.localeCompare(b.uniqueName),
    );
    if (visitItems.length === 0) continue;
    visits.push({ id, activation, expiry, node: "", items: visitItems });
    for (const entry of visitItems) {
      const prev = lastSeenMap.get(entry.uniqueName);
      if (!prev || prev.lastSeen <= activation) {
        lastSeenMap.set(entry.uniqueName, {
          uniqueName: entry.uniqueName,
          ducats: entry.ducats ?? prev?.ducats ?? null,
          credits: entry.credits ?? prev?.credits ?? null,
          visitId: id,
          lastSeen: activation,
        });
      }
    }
  }

  visits.sort((a, b) => b.activation - a.activation || a.id.localeCompare(b.id));
  const lastSeen = [...lastSeenMap.values()].sort((a, b) =>
    a.uniqueName.localeCompare(b.uniqueName),
  );
  const coverageStart = visits.length > 0 ? visits[visits.length - 1].activation : null;
  const updatedAt = visits.length > 0 ? visits[0].activation : Date.now();

  const doc = {
    version: 1,
    updatedAt,
    coverageStart,
    visits,
    lastSeen,
  };

  writeFileSync(OUTPUT_PATH, JSON.stringify(doc, null, 2) + "\n", "utf-8");

  console.log(
    `Wrote ${OUTPUT_PATH}\n` +
      `Visits: ${visits.length} (${datesSortedAsc[0] ?? "none"} .. ${datesSortedAsc[datesSortedAsc.length - 1] ?? "none"})\n` +
      `Excluded TennoCon dates in window: ${
        [...globalTennoConDates]
          .filter((d) => d >= START_DATE && d < END_DATE_EXCLUSIVE)
          .sort()
          .join(", ") || "none"
      }\n` +
      `Mapped visit-item entries: ${mappedEntries}\n` +
      `Unique items in lastSeen: ${lastSeen.length}\n` +
      `Unmapped items (${unmapped.size}):`,
  );
  for (const name of [...unmapped].sort()) {
    console.log(`  - ${name}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
