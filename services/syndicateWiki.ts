import type { ISyndicate, IVendor, IVendorOffer } from "warframe-public-export-plus";
import { deTextureUrl } from "../config/shared/deTextureUrl";
import { fallbackNameFromUniqueName } from "../config/shared/displayName";
import { normalizeErrorMessage } from "../config/shared/errors";
import { asRecord } from "../config/shared/objectValidation";
import type { SyndicateMeta } from "../config/shared/syndicateTypes";
import type {
  SyndicateOffering,
  SyndicateOfferingCategory,
  SyndicateTradeIn,
  SyndicateVendor,
  SyndicateVendorGroup,
  SyndicateVendorItem,
  SyndicateWikiData,
  SyndicateWikiEntry,
  SyndicateWikiKind,
  SyndicateWikiRank,
  VendorCadence,
} from "../config/shared/syndicateWikiTypes";
import { withCommunitySyndicates } from "../src/data/syndicateCommunity";
import generated from "../src/data/syndicateRanks.json";
import { readPepExport } from "./bundledGameData";
import { getGameLocale } from "./gameLocale";
import {
  getItemDatabaseGeneration,
  localizedNameFields,
  lookupItem,
  toIconMirrorUrl,
} from "./itemDatabase";
import { packIconSource, UNLISTED_ITEMS } from "./itemIconFallbacks";
import { withScope } from "./logger";
import { localizedDictValue } from "./regionNames";
import { getLiveVendors, type LiveVendorStock } from "./vendorLive";
import { STEEL_PATH_EPOCH_MS } from "./worldStateSteelPath";

const log = withScope("syndicateWiki");
const cache = new Map<string, SyndicateWikiData>();
let cachedGeneration: number | null = null;

const borrowedIcons = new Map([
  // The pack grants exactly one Sentinel weapon Riven and has no art of its own.
  [
    "/Lotus/Types/BoosterPacks/SingleSentinelRandomArtifact",
    "/Lotus/Upgrades/Mods/Randomized/RawSentinelWeaponRandomMod",
  ],
  [
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpBlueprint",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon",
  ],
]);

const PEELY_PAK = "/Lotus/Types/BoosterPacks/1999StickersPackEchoesArchimedea";
// Kaya's free and fixed Peely Paks have an empty icon, but they are the same
// sticker pack she sells beside them, so they show its art.
const borrowedPackIcons = new Map([
  [PEELY_PAK + "Fixed", PEELY_PAK],
  [PEELY_PAK + "Free", PEELY_PAK],
]);

interface Source {
  tag: string;
  kind: SyndicateWikiKind;
  wikiPage: string;
  dailyField?: string;
  meta?: SyndicateMeta;
  community?: boolean;
}

const planner = generated.syndicates as SyndicateMeta[];
const sources: Source[] = withCommunitySyndicates(planner).map((meta, index) => ({
  tag: meta.tag,
  kind: meta.kind === "normal" ? "aligned" : meta.kind,
  wikiPage: meta.wikiPage,
  meta,
  community: index >= planner.length,
}));
const groups: SyndicateWikiKind[] = ["aligned", "openWorld", "other", "rankless", "milestone"];
sources.push(
  {
    tag: "LibrarySyndicate",
    kind: "rankless",
    wikiPage: "Cephalon Simaris",
    dailyField: "DailyAffiliationLibrary",
  },
  { tag: "KahlSyndicate", kind: "milestone", wikiPage: "Kahl's Garrison" },
  { tag: "NightcapJournalSyndicate", kind: "milestone", wikiPage: "Nightcap" },
);
sources.sort((a, b) => groups.indexOf(a.kind) - groups.indexOf(b.kind));

function categoryFor(category: string | undefined, path: string): SyndicateOfferingCategory {
  if (category === "Recipe" || path.endsWith("Blueprint")) return "blueprints";
  if (
    category === "Arcane" ||
    category === "Arcanes" ||
    (path.includes("/Upgrades/CosmeticEnhancers/") && !/\/Peculiars?\//i.test(path))
  )
    return "arcanes";
  if (
    category === "Cosmetic" ||
    path.startsWith("/Lotus/Types/Items/MiscItems/PhotoboothTile") ||
    /\/(ShipDecos|Skins|Titles|Dyes)\/|SyndicateArmorPack|\/Colou?r(Picker|Palette)/.test(path)
  )
    return "cosmetics";
  if (
    category === "Gear" ||
    /\/(Restoratives|Consumables|FishBait|Lures)\/|\/Types\/Gameplay\/.*Fishing|LureGearItem$/.test(
      path,
    )
  )
    return "gear";
  if (category === "Mod" || category === "Mods") return "mods";
  if (
    category &&
    ["Weapon", "Primary", "Secondary", "Melee", "Arch-Gun", "Arch-Melee"].includes(category)
  )
    return "weapons";
  if (category === "Resource" || category === "Resources") return "resources";
  return "other";
}

function readTable(name: string) {
  try {
    const rows = readPepExport(name);
    if (rows) return rows;
    log.warn(name, "missing");
  } catch (err) {
    log.warn(name, "unreadable:", normalizeErrorMessage(err));
  }
  return {};
}

function packName(itemType: string, storeItem: string) {
  // Some packs have a localized store label but no inventory entry.
  if (itemType.includes("/BoosterPacks/"))
    return localizedDictValue(asRecord(readTable("ExportBoosterPacks")[itemType])?.name);
  if (itemType.includes("/Packages/"))
    return localizedDictValue(asRecord(readTable("ExportBundles")[storeItem])?.name);
  return null;
}

function itemIconSource(item: ReturnType<typeof lookupItem>): string | null {
  // DE serves the current texture, while browse.wf can lag and return 404.
  if (item?.deTexture) return deTextureUrl(item.deTexture);
  return item?.browseWfUrl ?? null;
}

function resolveItem(path: string) {
  const itemType = path.replace("/StoreItems/", "/");
  // Some items are indexed by their original store path.
  const base = lookupItem(itemType);
  const item = base ?? lookupItem(path);
  const name = item
    ? localizedNameFields(base ? itemType : path, item.name).displayName || item.name
    : packName(itemType, path);
  const packDonor = borrowedPackIcons.get(itemType);
  const packSource = item
    ? null
    : (packIconSource(path) ??
      packIconSource(itemType) ??
      (packDonor ? packIconSource(packDonor) : null));
  const packIcon = toIconMirrorUrl(packSource);
  const donorType = borrowedIcons.get(itemType);
  const donor = !item?.imageUrl && !packIcon && donorType ? lookupItem(donorType) : null;
  const iconUrl = item?.imageUrl ?? packIcon ?? donor?.imageUrl ?? null;
  let upstream = packIcon ? packSource : itemIconSource(donor ?? item);
  if (!upstream && donor?.imageUrl) {
    // An unlisted donor can borrow its art from another item in the database.
    const iconFrom = UNLISTED_ITEMS.find((entry) => entry.uniqueName === donorType)?.iconFrom;
    const original = iconFrom ? lookupItem(iconFrom) : null;
    if (original?.imageUrl === iconUrl) upstream = itemIconSource(original);
  }
  return {
    itemType,
    name: name || fallbackNameFromUniqueName(itemType),
    iconUrl,
    iconFallbackUrl:
      iconUrl && upstream !== iconUrl && process.env.WFHELPER_ICON_MIRROR_DISABLED !== "1"
        ? upstream
        : null,
    category: categoryFor(item?.category, itemType),
  };
}

function colour(value?: string) {
  return value && /^0x00[\da-f]{6}$/i.test(value) ? "#" + value.slice(4).toLowerCase() : null;
}

function buildEntry(
  { tag, kind, meta, wikiPage, dailyField, community = false }: Source,
  row?: ISyndicate,
): SyndicateWikiEntry {
  const milestone = kind === "milestone";
  const titles: readonly Omit<NonNullable<ISyndicate["titles"]>[number], "sacrifice">[] =
    row?.titles ?? meta?.titles ?? [];
  return {
    tag,
    kind,
    wikiPage,
    community,
    name: localizedDictValue(row?.name) ?? meta?.name ?? wikiPage,
    description: localizedDictValue(row?.description),
    colour: colour(row?.colour?.value),
    backgroundColour: colour(row?.backgroundColour?.value),
    iconPath: row?.icon ?? null,
    dailyBin: row?.dailyLimitBin?.replace(/^STANDING_LIMIT_BIN_/, "") || meta?.dailyBin || null,
    // The inventory has a Kahl pool, but both milestone ladders advance without standing.
    dailyField: milestone ? null : (dailyField ?? meta?.dailyField ?? null),
    ranks: titles
      .map<SyndicateWikiRank>((t) => {
        const upstream = t.icon ? "https://browse.wf" + t.icon : null;
        const sigilUrl = toIconMirrorUrl(upstream);
        return {
          level: t.level,
          title:
            localizedDictValue(t.name) ??
            meta?.titles.find((r) => r.level === t.level)?.name ??
            String(t.level),
          minStanding: milestone ? null : t.minStanding,
          maxStanding: milestone ? null : t.maxStanding,
          perks: localizedDictValue(t.description),
          sigilUrl,
          sigilFallbackUrl: sigilUrl && upstream !== sigilUrl ? upstream : null,
        };
      })
      .sort((a, b) => a.level - b.level),
    tradeIns: (row?.medallions ?? []).map<SyndicateTradeIn>(({ itemType, standing }) => {
      const { name, iconUrl, iconFallbackUrl } = resolveItem(itemType);
      return { itemType, name, iconUrl, iconFallbackUrl, standing };
    }),
    tradeInsCappedByDailyLimit: row?.medallionsCappedByDailyLimit ?? false,
    offerings: (row?.favours ?? []).map<SyndicateOffering>(
      ({ storeItem, standingCost, creditsCost, requiredLevel }) => ({
        storeItem,
        ...resolveItem(storeItem),
        standingCost,
        creditsCost,
        requiredRank: requiredLevel || null,
      }),
    ),
  };
}

const birdManifest = "EntratiLabs/EntratiLabVendorManifest";
const vendorSources: {
  path: string;
  name: string;
  nameKey?: string;
  syndicateTag: string | null;
}[] = [
  { path: "Kahl/ChipperVendorManifest", name: "Chipper", syndicateTag: "KahlSyndicate" },
  {
    path: "Zariman/ArchimedeanVendorManifest",
    name: "Archimedean Yonta",
    syndicateTag: "ZarimanSyndicate",
  },
  {
    path: "Zariman/ZarimanCommisionsManifestArchimedean",
    name: "Archimedean Yonta",
    syndicateTag: "ZarimanSyndicate",
  },
  { path: birdManifest, name: "Bird 3", syndicateTag: "EntratiLabSyndicate" },
  {
    path: "EntratiLabs/EntratiLabsCommisionsManifest",
    name: "Loid",
    nameKey: "/Lotus/Language/EntratiLab/EntratiGeneral/HumanLoid",
    syndicateTag: "EntratiLabSyndicate",
  },
  {
    path: "TheHex/HexScaldranWeaponsVendorManifest",
    name: "Minerva",
    syndicateTag: "HexSyndicate",
  },
  {
    path: "TheHex/Temple1999VendorManifest",
    name: "Flare",
    nameKey: "/Lotus/Language/1999/MessengerFlareName",
    syndicateTag: "HexSyndicate",
  },
  { path: "TheHex/Nova1999ConquestShopManifest", name: "Kaya", syndicateTag: "HexSyndicate" },
  {
    path: "Solaris/NightcapVendorManifest",
    name: "Nightcap",
    nameKey: "/Lotus/Language/NokkoColony/NokkoVendorName",
    syndicateTag: "NightcapJournalSyndicate",
  },
  {
    path: "Hubs/TeshinHardModeVendorManifest",
    name: "Teshin",
    nameKey: "/Lotus/Language/Game/Teshin",
    syndicateTag: null,
  },
];

const cadences = {
  always: { kind: "static" },
  weekly: {
    kind: "rotating",
    periodHours: 168,
    anchor: new Date(STEEL_PATH_EPOCH_MS).toISOString(),
  },
  // The wiki gives Yonta's 8-hour refresh but no start time, and neither the
  // worldstate nor the export carries one. Only DE's vendor answer, read with
  // the game's session, times them (see withLiveStock).
  commissions: { kind: "rotating", periodHours: 8, anchor: null },
  decor: { kind: "rotating", periodHours: 24, anchor: null },
  shards: { kind: "rotating", periodHours: 168, anchor: "2022-09-12T00:00:00.000Z" },
} satisfies Record<string, VendorCadence>;

function vendorItem(offer: IVendorOffer): SyndicateVendorItem {
  const { itemType, name, iconUrl, iconFallbackUrl } = resolveItem(offer.storeItem);
  return {
    storeItem: offer.storeItem,
    itemType,
    name,
    iconUrl,
    iconFallbackUrl,
    quantity: offer.quantity,
    prices: (offer.itemPrices ?? []).map(({ ItemType, ItemCount }) => {
      const { itemType, name, iconUrl, iconFallbackUrl } = resolveItem(ItemType);
      return { itemType, name, iconUrl, iconFallbackUrl, count: ItemCount };
    }),
    standingCost: offer.syndicate?.standingCost || null,
    requiredRank: offer.syndicate?.minRank || null,
    purchaseLimit: offer.purchaseLimit ?? null,
  };
}

function vendorGroups(path: string, manifest: IVendor): SyndicateVendorGroup[] {
  const { items, numItems } = manifest;
  const count = numItems && numItems.minValue === numItems.maxValue ? numItems.minValue : null;
  const showAll = count !== null && count >= items.length;
  const result = new Map<string, SyndicateVendorGroup>();
  for (const offer of items) {
    let id: keyof typeof cadences | "weeklyLimits";
    if (offer.alwaysOffered) id = "always";
    // Commission prices still refresh when every tier is available.
    else if (offer.durationHours === 8) id = "commissions";
    else if (path === birdManifest && offer.bin === 3) id = "shards";
    else if (offer.rotatedWeekly) id = "weekly";
    else if (offer.durationHours === 168) id = "weeklyLimits";
    else if (showAll) id = "always";
    else if (offer.durationHours === 24) id = "decor";
    else throw new Error("Unknown vendor cadence for " + offer.storeItem);

    let group = result.get(id);
    if (!group) {
      const cadence = id === "weeklyLimits" ? cadences.weekly : cadences[id];
      group = { id, cadence, offeredPerCycle: null, items: [] };
      result.set(id, group);
    }
    group.items.push(vendorItem(offer));
  }
  for (const group of result.values()) {
    if (group.id === "always" || showAll) group.offeredPerCycle = group.items.length;
    // Teshin's two timed offers are separate from the weekly reward pool.
    // Bird 3 only specifies a combined count across decor and shards.
    else if (group.id === "weeklyLimits" || result.size === 1) group.offeredPerCycle = count;
  }
  return [...result.values()];
}

function buildVendors(): SyndicateVendor[] {
  const table = readTable("ExportVendors") as Record<string, IVendor>;
  const vendors: SyndicateVendor[] = [];
  for (const { path, name, nameKey, syndicateTag } of vendorSources) {
    const id = "/Lotus/Types/Game/VendorManifests/" + path;
    const manifest = table[id];
    if (!manifest) continue;
    try {
      vendors.push({
        id,
        name: localizedDictValue(nameKey) ?? name,
        syndicateTag,
        live: false,
        groups: vendorGroups(path, manifest),
      });
    } catch (err) {
      log.warn(id, normalizeErrorMessage(err));
    }
  }
  return vendors;
}

const HOUR_MS = 60 * 60_000;
// The export writes some offers as /Lotus/Types/StoreItems/... and others as
// /Lotus/StoreItems/Types/...; either way the wrapper segment is not part of the item.
const storeKey = (path: string) => path.replace("/StoreItems/", "/");
// Clock skew between DE and this machine.
const EXPIRY_SLACK_MS = 5 * 60_000;

/** Fills a group's missing anchor from DE's expiry and marks what is on sale. Only an
 *  expiry within one period after the answer was read counts; without one a group keeps
 *  its bundled cadence and possible stock. */
export function withLiveStock(
  vendor: SyndicateVendor,
  live: LiveVendorStock | undefined,
  nowMs: number,
): SyndicateVendor {
  if (!live) return vendor;
  const rotating = vendor.groups.filter((group) => group.cadence.kind === "rotating");
  const plausible = (ms: number | null, periodMs: number): ms is number =>
    ms !== null && ms > live.fetchedAt && ms - live.fetchedAt <= periodMs + EXPIRY_SLACK_MS;
  let anyLive = false;
  const groups = vendor.groups.map((group) => {
    const { cadence } = group;
    if (cadence.kind !== "rotating") return group;
    const periodMs = cadence.periodHours * HOUR_MS;
    const stocked = new Map(group.items.map((item) => [storeKey(item.storeItem), item.storeItem]));
    const offers = live.offers.flatMap((offer) => {
      const storeItem = stocked.get(storeKey(offer.storeItem));
      return storeItem ? [{ ...offer, storeItem }] : [];
    });
    const expiries = offers.map((offer) => offer.expiryMs).filter((ms) => plausible(ms, periodMs));
    // The vendor expiry is the soonest offer's, so it only times a vendor with one schedule.
    const vendorExpiry =
      rotating.length === 1 && plausible(live.expiryMs, periodMs) ? live.expiryMs : null;
    const end = expiries.length ? Math.min(...expiries) : vendorExpiry;
    if (end === null) return group;
    const anchor = cadence.anchor ?? new Date(end - periodMs).toISOString();
    const timed = { ...group, cadence: { ...cadence, anchor } };
    // Without offers the answer still times the group but says nothing about its stock.
    if (!offers.length || nowMs >= end) return timed;
    anyLive = true;
    return {
      ...timed,
      live: {
        until: new Date(end).toISOString(),
        storeItems: [...new Set(offers.map((offer) => offer.storeItem))],
      },
    };
  });
  return { ...vendor, live: anyLive, groups };
}

export function getSyndicateWiki(): SyndicateWikiData {
  const data = bundledSyndicateWiki();
  const live = getLiveVendors();
  if (!live.size) return data;
  const now = Date.now();
  return {
    ...data,
    vendors: data.vendors.map((vendor) => withLiveStock(vendor, live.get(vendor.id), now)),
  };
}

function bundledSyndicateWiki(): SyndicateWikiData {
  const generation = getItemDatabaseGeneration();
  if (generation !== cachedGeneration) {
    cache.clear();
    cachedGeneration = generation;
  }
  const locale = getGameLocale();
  const cached = cache.get(locale);
  if (cached) return cached;
  const table = readTable("ExportSyndicates") as Record<string, ISyndicate>;
  const syndicates: SyndicateWikiEntry[] = [];
  for (const source of sources) {
    try {
      syndicates.push(buildEntry(source, table[source.tag]));
    } catch (err) {
      log.warn(source.tag, normalizeErrorMessage(err));
    }
  }
  const data = { locale, syndicates, vendors: buildVendors() };
  if (generation !== null) cache.set(locale, data);
  return data;
}
