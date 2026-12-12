import { withScope } from "./logger";
import {
  getWfcdCategoryOverride,
  readWfcdItems,
  readWfcdVersion,
  type WfcdItem,
} from "./bundledGameData";
import { normalizeErrorMessage } from "../config/shared/errors";
import { asRecord } from "../config/shared/objectValidation";
import { normalizeDucats } from "../config/shared/numeric";
import { normalizeWfmSlug } from "../config/shared/wfm";
import type { RelicDataInfo } from "../config/shared/relicDataInfo";
import { relicRewardRarity } from "./relicRarity";
import { sortRelicRewards } from "../config/shared/relicRewardOrder";
import { isWfcdRewardCount } from "../config/shared/wfcdRelicRules";
import { rewardDisplayName } from "./overlayNames";
import { getOverlay, type DeRelicReward } from "./publicExportSource";
import { isRelicVaulted } from "./relicVaulting";
import {
  localizedNameFields,
  lookupItem,
  lookupItemByNameOrSlug,
  toIconMirrorUrl,
} from "./itemDatabase";

const log = withScope("relicService");

const WFCD_CDN = "https://cdn.warframestat.us/img/";
const MAX_RELIC_DROP_LOCATIONS = 20;
const QUALITIES = new Set(["Intact", "Exceptional", "Flawless", "Radiant"]);

type RelicQualityKey = "intact" | "exceptional" | "flawless" | "radiant";
const TIERS = new Set(["Lith", "Meso", "Neo", "Axi", "Requiem", "Vanguard"]);

interface RelicReward {
  name: string;
  uniqueName: string | null;
  imageUrl: string | null;
  rarity: string;
  chance: number;
  urlName: string | null;
  wfmId: string | null;
  ducats: number | null;
}

interface RelicQuality {
  uniqueName: string | null;
  rewards: RelicReward[];
}

interface RelicDropLocation {
  location: string;
  rotation?: string;
  chance: number;
}

interface RelicGroup {
  key: string;
  name: string;
  tier: string;
  code: string;
  vaulted: boolean;
  dropLocations?: RelicDropLocation[];
  dropLocationTotal?: number;
  dropLocationsOutdated?: true;
  imageUrl: string | null;
  qualities: Record<string, RelicQuality>;
}

interface RelicDatabase {
  groups: Record<string, RelicGroup>;
  byUniqueName: Record<string, { groupKey: string; quality: RelicQualityKey }>;
}

interface RelicRewardItem {
  [key: string]: unknown;
  name: string;
  uniqueName: string | null;
  urlName: string | null;
  rarity: string;
  ducats: number | null;
  /** True only while every relic that can drop this reward is vaulted. */
  vaulted: boolean;
}

/** A relic as @wfcd/items ships it, or as the backend's trimmed copy of it carries it. */
type RelicSourceRow = Pick<
  WfcdItem,
  "uniqueName" | "name" | "vaulted" | "imageName" | "drops" | "rewards"
> & { dropCount?: number };

interface DownloadedRelics {
  version: string;
  publishedAt: string | null;
  relics: readonly RelicSourceRow[];
}

let _db: RelicDatabase | null = null;
let _downloaded: DownloadedRelics | null = null;

/** Updates the fallback rows used when there is no feed override. */
export function setDownloadedRelics(data: DownloadedRelics | null): void {
  _downloaded = data;
  invalidateRelicDatabase();
}

/** Drops the cached database so the next read rebuilds it, e.g. after the DE overlay changes. */
export function invalidateRelicDatabase(): void {
  _db = null;
}

export function getRelicDataInfo(): RelicDataInfo {
  const downloaded = getWfcdCategoryOverride("Relics") ?? _downloaded;
  if (downloaded) {
    return {
      version: downloaded.version,
      source: "downloaded",
      publishedAt: downloaded.publishedAt,
    };
  }
  return { version: readWfcdVersion(), source: "bundled", publishedAt: null };
}

export function getRelicRewardItems(): RelicRewardItem[] {
  const seen = new Map<string, RelicRewardItem>();
  for (const group of Object.values(getRelicDatabase().groups)) {
    for (const quality of Object.values(group.qualities)) {
      for (const reward of quality.rewards) {
        if (!reward.name) continue;
        const existing = seen.get(reward.name);
        if (existing) {
          existing.vaulted = existing.vaulted && group.vaulted;
          continue;
        }
        const resolved = lookupItemByNameOrSlug(reward.name, reward.urlName);
        const dbEntry =
          resolved?.item || (reward.uniqueName ? lookupItem(reward.uniqueName) : null);
        const uniqueName = resolved?.uniqueName || reward.uniqueName || null;
        seen.set(reward.name, {
          name: reward.name,
          ...localizedNameFields(uniqueName, reward.name),
          uniqueName,
          urlName: reward.urlName || null,
          rarity: reward.rarity || "Common",
          ducats: reward.ducats ?? dbEntry?.ducats ?? null,
          vaulted: group.vaulted,
        });
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Mirrors inline, unlike itemDatabase's raw builder whose callers mirror later
// via chooseImageUrl. Same shape, different contract - keep the names apart.
function buildMirroredWfcdImageUrl(imageName: string | null | undefined): string | null {
  const trimmed = typeof imageName === "string" ? imageName.trim() : "";
  return trimmed ? toIconMirrorUrl(WFCD_CDN + trimmed) : null;
}

const RELIC_PROJECTION_PATH = "/Lotus/Types/Game/Projections/";

/** Nearly every @wfcd reward row carries the containing relic's uniqueName instead of
 *  the item's, so the item database resolves the reward by name or WFM slug. */
function rewardItemUniqueName(
  item: { uniqueName?: unknown; name?: unknown } | undefined,
  rawSlug: string | null,
): string | null {
  const own = typeof item?.uniqueName === "string" ? item.uniqueName : "";
  if (own && !own.startsWith(RELIC_PROJECTION_PATH)) return own;
  const name = typeof item?.name === "string" ? item.name : null;
  return lookupItemByNameOrSlug(name, rawSlug)?.uniqueName ?? null;
}

function readRelicRows(): readonly RelicSourceRow[] | null {
  if (_downloaded && !getWfcdCategoryOverride("Relics")) return _downloaded.relics;
  try {
    const relics = readWfcdItems(["Relics"]);
    // Reading the feed can clear a bad override.
    if (_downloaded && !getWfcdCategoryOverride("Relics")) return _downloaded.relics;
    if (relics.length === 0) throw new Error("Relics.json is missing or empty");
    return relics;
  } catch (err) {
    log.error("[RelicDB] @wfcd/items not available:", normalizeErrorMessage(err));
    return null;
  }
}

const DE_QUALITY_BY_SUFFIX: Record<string, RelicQualityKey> = {
  Bronze: "intact",
  Silver: "exceptional",
  Gold: "flawless",
  Platinum: "radiant",
};

type DeRarity = "Common" | "Uncommon" | "Rare";

const DE_RARITY: Record<string, DeRarity> = {
  COMMON: "Common",
  UNCOMMON: "Uncommon",
  RARE: "Rare",
};

/** Per-reward drop percent by refinement, the table relicRarity matches WFCD chances to. */
const DE_CHANCE: Record<RelicQualityKey, Record<DeRarity, number>> = {
  intact: { Common: 25.33, Uncommon: 11, Rare: 2 },
  exceptional: { Common: 23.33, Uncommon: 13, Rare: 4 },
  flawless: { Common: 20, Uncommon: 17, Rare: 6 },
  radiant: { Common: 16.67, Uncommon: 20, Rare: 10 },
};

const DE_RELIC_NAME = /^(\S+) (.+) Relic$/;
const DE_QUALITY_SUFFIX = /(Bronze|Silver|Gold|Platinum)$/;

/** Group art follows WFCD: the tier's Intact icon, with Requiem and Vanguard borrowing other art. */
const TIER_IMAGE: Record<string, string> = {
  Requiem: "RelicImmortalD.png",
  Vanguard: "RelicAxiD.png",
};

/** Market slug and id of rewards the WFCD rows already resolved, keyed by item uniqueName. */
type RewardMarketIndex = Map<string, { urlName: string | null; wfmId: string | null }>;

interface DeOverlayRelic {
  uniqueName?: string;
  name?: string;
  relicRewards?: unknown;
}

/**
 * Names a reward the item database lacks the way WFCD does: a part blueprint takes its
 * component's name plus "Blueprint" (and its ducats and image), anything else reads its
 * path's last segment as words and carries no item data. The derived name is not in the
 * item database by definition, so no name lookup runs here.
 */
function deFallbackReward(uniqueName: string): {
  name: string;
  item: ReturnType<typeof lookupItem>;
} | null {
  const stem = uniqueName.slice(uniqueName.lastIndexOf("/") + 1);
  if (!stem) return null;
  const part = stem.endsWith("Blueprint")
    ? lookupItem(uniqueName.replace(/Blueprint$/, "Component"))
    : null;
  const name = part?.name
    ? `${part.name} Blueprint`
    : stem.replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  if (!name) return null;
  return { name, item: part };
}

/**
 * A relic's rewards at one refinement, or null when the list cannot be trusted: a
 * malformed row (no name, unknown rarity, bad count) or an empty or oversized list would
 * publish a distribution with missing drops, so that refinement is skipped whole.
 */
function deRelicRewards(
  rewards: readonly DeRelicReward[],
  quality: RelicQualityKey,
  market: RewardMarketIndex,
): RelicReward[] | null {
  if (!isWfcdRewardCount(rewards.length)) return null;
  const out: RelicReward[] = [];
  for (const row of rewards) {
    const rarity = typeof row?.rarity === "string" ? DE_RARITY[row.rarity] : undefined;
    if (typeof row?.rewardName !== "string" || !row.rewardName || !rarity) return null;
    const count = row.itemCount ?? 1;
    if (!Number.isInteger(count) || count < 1) return null;
    // DE lists store paths; the item database keys the same items without "StoreItems".
    const uniqueName = row.rewardName.replace("/Lotus/StoreItems/", "/Lotus/");
    const known = lookupItem(uniqueName);
    const fallback = known?.name ? null : deFallbackReward(uniqueName);
    const item = fallback?.item ?? known;
    const itemName = known?.name || fallback?.name;
    // The bonus count reads as WFCD writes it ("2X Forma Blueprint"); "Unknown" is the
    // stand-in the WFCD rows use when an item has no name.
    const name = itemName ? (count > 1 ? `${count}X ${itemName}` : itemName) : "Unknown";
    const listing = market.get(uniqueName);
    out.push({
      name,
      ...rewardDisplayName(uniqueName, name),
      uniqueName,
      imageUrl: item?.imageUrl ?? null,
      rarity,
      chance: DE_CHANCE[quality][rarity],
      urlName: listing?.urlName ?? null,
      wfmId: listing?.wfmId ?? null,
      ducats: normalizeDucats(item?.ducats),
    });
  }
  return sortRelicRewards(out, "rare-first");
}

/**
 * Adds relics only DE's live export lists (the overlay holds nothing the bundled export
 * has). WFCD wins: a relic is skipped once a WFCD row names its group or uniqueName, so
 * the DE copy drops out as soon as WFCD ships it.
 */
function addDeOnlyRelics(
  groupsMap: Map<string, RelicGroup>,
  byUniqueNameMap: Map<string, { groupKey: string; quality: RelicQualityKey }>,
  market: RewardMarketIndex,
): void {
  const overlayRelics = getOverlay()?.exports.ExportRelics;
  if (!overlayRelics) return;

  const added = new Map<string, RelicGroup>();
  for (const relic of Object.values(overlayRelics) as DeOverlayRelic[]) {
    const { uniqueName, name } = relic;
    if (!uniqueName || !name || !Array.isArray(relic.relicRewards)) continue;
    if (byUniqueNameMap.has(uniqueName)) continue;
    const match = DE_RELIC_NAME.exec(name);
    const suffix = DE_QUALITY_SUFFIX.exec(uniqueName)?.[1];
    if (!match || !suffix || !TIERS.has(match[1])) continue;

    const [, tier, code] = match;
    const baseName = `${tier} ${code}`;
    if (groupsMap.has(baseName)) continue;

    const quality = DE_QUALITY_BY_SUFFIX[suffix];
    const rewards = deRelicRewards(relic.relicRewards as DeRelicReward[], quality, market);
    if (!rewards) continue;
    let group = added.get(baseName);
    if (!group) {
      group = {
        key: baseName,
        name: baseName,
        tier,
        code,
        vaulted: false,
        imageUrl: buildMirroredWfcdImageUrl(TIER_IMAGE[tier] ?? `Relic${tier}D.png`),
        qualities: {},
      };
      added.set(baseName, group);
    }
    group.qualities[quality] = {
      uniqueName,
      rewards,
    };
    byUniqueNameMap.set(uniqueName, { groupKey: baseName, quality });
  }
  for (const [key, group] of added) groupsMap.set(key, group);
}

function normalizeDropLocations(drops: unknown) {
  if (!Array.isArray(drops)) return undefined;
  const best = new Map<string, RelicDropLocation>();
  for (const raw of drops) {
    const row = asRecord(raw);
    if (!row || typeof row.location !== "string") continue;
    const source = row.location.trim();
    const suffix = /,\s*rotation\s+(\S+)$/i.exec(source);
    const location = suffix ? source.slice(0, suffix.index).trimEnd() : source;
    // WFCD already reports percentages, including values below 1%.
    const { chance } = row;
    if (!location || typeof chance !== "number" || !Number.isFinite(chance) || chance <= 0)
      continue;
    const explicitRotation = typeof row.rotation === "string" ? row.rotation.trim() : "";
    const rotation = explicitRotation || suffix?.[1] || "";
    const key = JSON.stringify([location, rotation]);
    const previous = best.get(key);
    if (!previous || chance > previous.chance) {
      best.set(key, rotation ? { location, rotation, chance } : { location, chance });
    }
  }
  if (!best.size) return undefined;
  const locations = [...best.values()]
    .sort((a, b) => b.chance - a.chance || a.location.localeCompare(b.location))
    .slice(0, MAX_RELIC_DROP_LOCATIONS);
  return { locations, total: best.size };
}

function readBundledRelicDrops(): Map<string, WfcdItem["drops"]> {
  try {
    const relics = readWfcdItems(["Relics"]);
    if (relics.length === 0) throw new Error("Relics.json is missing or empty");
    return new Map(relics.map(({ uniqueName, drops }) => [uniqueName, drops]));
  } catch (err) {
    log.warn("[RelicDB] Bundled relic drops not available:", normalizeErrorMessage(err));
    return new Map();
  }
}

function buildRelicDatabase(): RelicDatabase {
  const relics = readRelicRows();
  if (!relics) return { groups: {}, byUniqueName: {} };

  const usingDownloadedRows = relics === _downloaded?.relics;
  let bundledDrops: Map<string, WfcdItem["drops"]> | undefined;
  const groupsMap = new Map<string, RelicGroup>();
  const byUniqueNameMap = new Map<string, { groupKey: string; quality: RelicQualityKey }>();
  const market: RewardMarketIndex = new Map();

  for (const relic of relics) {
    const parts = (relic.name || "").split(" ");
    if (parts.length < 3) continue;

    const quality = parts[parts.length - 1];
    if (!QUALITIES.has(quality)) continue;

    const tier = parts[0];
    if (!TIERS.has(tier)) continue;

    const baseName = parts.slice(0, -1).join(" ");
    const code = parts.slice(1, -1).join(" ");

    if (!groupsMap.has(baseName)) {
      groupsMap.set(baseName, {
        key: baseName,
        name: baseName,
        tier,
        code,
        vaulted: isRelicVaulted(relic),
        imageUrl: null,
        qualities: {},
      });
    }

    const group = groupsMap.get(baseName)!;
    group.vaulted = group.vaulted && isRelicVaulted(relic);

    if (quality === "Intact" || (!group.qualities.intact && !group.dropLocations)) {
      let drops = relic.drops;
      let outdated = false;
      // Downloaded rows carry only dropCount, so recover known locations from the bundled relic.
      if (usingDownloadedRows && !Array.isArray(drops) && (relic.dropCount ?? 0) > 0) {
        bundledDrops ??= readBundledRelicDrops();
        drops = bundledDrops.get(relic.uniqueName);
        outdated = Array.isArray(drops) && drops.length !== relic.dropCount;
      }
      const normalized = normalizeDropLocations(drops);
      if (normalized) {
        group.dropLocations = normalized.locations;
        group.dropLocationTotal = normalized.total;
      } else if (quality === "Intact") {
        delete group.dropLocations;
        delete group.dropLocationTotal;
      }
      if (normalized && outdated) group.dropLocationsOutdated = true;
      else delete group.dropLocationsOutdated;
    }

    if (relic.imageName) {
      if (quality === "Intact" || !group.imageUrl) {
        group.imageUrl = buildMirroredWfcdImageUrl(relic.imageName);
      }
    }

    group.qualities[quality.toLowerCase()] = {
      uniqueName: relic.uniqueName || null,
      rewards: (relic.rewards || []).map((r) => {
        const rawSlug = r.item?.warframeMarket?.urlName || r.item?.warframeMarket?.url_name || null;
        const uniqueName = rewardItemUniqueName(r.item, rawSlug);
        const urlName = normalizeWfmSlug(rawSlug);
        const wfmId = r.item?.warframeMarket?.id || null;
        if (uniqueName && (urlName || wfmId) && !market.has(uniqueName)) {
          market.set(uniqueName, { urlName, wfmId });
        }
        return {
          name: r.item?.name || "Unknown",
          ...localizedNameFields(uniqueName, r.item?.name || "Unknown"),
          uniqueName,
          imageUrl: buildMirroredWfcdImageUrl(r.item?.imageName),
          rarity: relicRewardRarity(quality, r.chance || 0, r.rarity || "Common"),
          chance: r.chance || 0,
          urlName,
          wfmId,
          ducats: normalizeDucats(r.item?.ducats),
        };
      }),
    };

    if (relic.uniqueName) {
      byUniqueNameMap.set(relic.uniqueName, {
        groupKey: baseName,
        quality: quality.toLowerCase() as RelicQualityKey,
      });
    }
  }

  addDeOnlyRelics(groupsMap, byUniqueNameMap, market);

  const groups = Object.fromEntries(groupsMap);
  const byUniqueName = Object.fromEntries(byUniqueNameMap);

  return { groups, byUniqueName };
}

export function getRelicDatabase(): RelicDatabase {
  if (!_db) {
    log.time("[RelicDB] build");
    _db = buildRelicDatabase();
    const n = Object.keys(_db.groups).length;
    log.info(`[RelicDB] ${n} relic groups indexed`);
    log.timeEnd("[RelicDB] build");
  }
  return _db;
}
