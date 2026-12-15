import type { ItemDbEntry, ParsedItem } from "../../types/inventory.js";
import type { MessageKey } from "../i18n.js";
import { buildParsedItemFromDb } from "../parsedItemFromDb.js";
import {
  MOD_SOURCE_KINDS,
  PLACE_TAG_PREFIX,
  pairedSourceTag,
  type ModInfo,
  type ModSourceKind,
} from "../../../config/shared/modInfo.js";

export type ModOwnership = "owned" | "all" | "missing";

const MISSING_SUFFIX = "#missing";

export interface ModCollectionFilters {
  ownership: ModOwnership;
  /** "" means any; otherwise a ModSlot. */
  slot: string;
  rarity: string;
  set: string;
  /** "" means any; otherwise a ModSourceKind. */
  source: string;
  place: string;
}

export const DEFAULT_MOD_FILTERS: ModCollectionFilters = {
  ownership: "owned",
  slot: "",
  rarity: "",
  set: "",
  source: "",
  place: "",
};

export const MOD_SLOTS = [
  "warframe",
  "aura",
  "primary",
  "shotgun",
  "secondary",
  "melee",
  "stance",
  "companion",
  "archwing",
  "necramech",
  "parazon",
  "kdrive",
  "railjack",
  "other",
] as const;
type ModSlot = (typeof MOD_SLOTS)[number];

export const MOD_SLOT_LABEL_KEYS: Record<ModSlot, MessageKey> = {
  warframe: "mods.slot.warframe",
  aura: "mods.slot.aura",
  primary: "mods.slot.primary",
  shotgun: "mods.slot.shotgun",
  secondary: "mods.slot.secondary",
  melee: "mods.slot.melee",
  stance: "mods.slot.stance",
  companion: "mods.slot.companion",
  archwing: "mods.slot.archwing",
  necramech: "mods.slot.necramech",
  parazon: "mods.slot.parazon",
  kdrive: "mods.slot.kdrive",
  railjack: "mods.slot.railjack",
  other: "mods.slot.other",
};

export const MOD_RARITIES = ["Common", "Uncommon", "Rare", "Legendary"] as const;

export const MOD_RARITY_LABEL_KEYS: Record<(typeof MOD_RARITIES)[number], MessageKey> = {
  Common: "mods.rarity.common",
  Uncommon: "mods.rarity.uncommon",
  Rare: "mods.rarity.rare",
  Legendary: "mods.rarity.legendary",
};

export const MOD_SOURCE_LABEL_KEYS: Record<ModSourceKind, MessageKey> = {
  enemy: "mods.source.enemy",
  mission: "mods.source.mission",
  bounty: "world.bounties",
  syndicate: "mods.source.syndicate",
  relic: "common.relics",
  other: "mods.source.other",
};

/** In-game names of the sets whose uniqueName id differs from them. */
const MOD_SET_NAMES: Readonly<Record<string, string>> = {
  Hawk: "Aero",
  Ashen: "Carnis",
  Boneblade: "Jugulus",
  Raptor: "Motus",
  Spider: "Proton",
  Femur: "Saxum",
};

/** The set's in-game name; the id itself when the game uses it unchanged. */
export function modSetLabel(id: string): string {
  return MOD_SET_NAMES[id] ?? id;
}

export { MOD_SOURCE_KINDS };

const SLOT_BY_TYPE: Record<string, ModSlot> = {
  "Warframe Mod": "warframe",
  "Primary Mod": "primary",
  "Shotgun Mod": "shotgun",
  "Secondary Mod": "secondary",
  "Melee Mod": "melee",
  "Stance Mod": "stance",
  "Posture Mod": "stance",
  "Companion Mod": "companion",
  "Archwing Mod": "archwing",
  "Arch-Gun Mod": "archwing",
  "Arch-Melee Mod": "archwing",
  "Necramech Mod": "necramech",
  "Parazon Mod": "parazon",
  "K-Drive Mod": "kdrive",
  "Railjack Mod": "railjack",
  "Plexus Mod": "railjack",
};

/**
 * Slot of a general compatName. WFCD types some cards by another family than the one they fit:
 * Intruder is a "Warframe Mod" for the Parazon, Parry one for melee, Motus Setup a "Primary Mod"
 * for shotguns. A compat naming one weapon, frame or companion type ("Soma Prime", "Frost",
 * "Claws") is absent here and leaves the slot to the card type.
 */
const SLOT_BY_COMPAT: Record<string, ModSlot> = {
  WARFRAME: "warframe",
  AURA: "aura",
  PRIMARY: "primary",
  Rifle: "primary",
  "Assault Rifle": "primary",
  "Rifle (No Aoe)": "primary",
  Sniper: "primary",
  Bow: "primary",
  Shotgun: "shotgun",
  Pistol: "secondary",
  "Pistol (No Aoe)": "secondary",
  Thrown: "secondary",
  Tome: "secondary",
  Melee: "melee",
  "Thrown Melee": "melee",
  Parazon: "parazon",
  Archwing: "archwing",
  Archgun: "archwing",
  Archmelee: "archwing",
  Necramech: "necramech",
  "K-Drive": "kdrive",
  COMPANION: "companion",
  ROBOTIC: "companion",
  BEAST: "companion",
  PREDASITE: "companion",
  VULPAPHYLA: "companion",
  Sentinel: "companion",
  Moa: "companion",
  Hound: "companion",
  Kavat: "companion",
  Kubrow: "companion",
};

export function modSlotOf(entry: Pick<ItemDbEntry, "type" | "mod"> | undefined): ModSlot {
  if (!entry) return "other";
  const type = SLOT_BY_TYPE[entry.type ?? ""];
  // Stances are filed by their card type: their compat is the weapon class ("Daggers", "Claws").
  if (type === "stance") return type;
  const compat = entry.mod?.compat;
  return (compat ? SLOT_BY_COMPAT[compat] : undefined) ?? type ?? "other";
}

/** Rank-split rows key as `<uniqueName>#r<rank>m<max>`; the database knows the bare name. */
export function modDbKey(internalName: string): string {
  const hash = internalName.indexOf("#");
  return hash < 0 ? internalName : internalName.slice(0, hash);
}

/**
 * A card the account lacks, built by buildMissingModItems. Full Sets incomplete-set rows also
 * hold zero copies but are real rows, so the zero amount alone does not say "missing".
 */
export function isMissingModRow(item: { internalName?: string }): boolean {
  return item.internalName?.endsWith(MISSING_SUFFIX) ?? false;
}

function isCollectionMod(entry: ItemDbEntry | undefined): entry is ItemDbEntry & { mod: ModInfo } {
  return entry?.mod != null && (entry.category === "Mods" || entry.category === "Mod");
}

/**
 * The owned rows that count toward the collection: every parsed item whose database entry is a
 * collection mod, wherever the inventory files it. Peculiar mods sit under "arcanes", so a
 * mods-group filter would leave them reading as missing.
 */
export function ownedCollectionMods<T extends Pick<ParsedItem, "internalName">>(
  parsedItems: ReadonlyArray<T>,
  itemDb: Record<string, ItemDbEntry>,
): T[] {
  return parsedItems.filter((item) => isCollectionMod(itemDb[modDbKey(item.internalName)]));
}

/** Every collectable mod the account owns no copy of, one row each, as owned-count-0 items. */
export function buildMissingModItems(
  itemDb: Record<string, ItemDbEntry>,
  ownedMods: ReadonlyArray<Pick<ParsedItem, "internalName" | "name">>,
): ParsedItem[] {
  const ownedKeys = new Set(ownedMods.map((item) => modDbKey(item.internalName)));
  // Conclave and beginner copies share a card name; owning either covers the card.
  const seenNames = new Set(ownedMods.map((item) => item.name.toLowerCase()));
  const noOwnership = new Map<string, number>();
  const missing: ParsedItem[] = [];
  const entries = Object.entries(itemDb)
    .filter((pair): pair is [string, ItemDbEntry & { mod: ModInfo }] => isCollectionMod(pair[1]))
    // Tradable copy first, so a same-name duplicate keeps the one with a market.
    .sort(([, a], [, b]) => Number(b.tradable === true) - Number(a.tradable === true));
  for (const [uniqueName, entry] of entries) {
    const name = (entry.name ?? "").trim();
    if (!name || ownedKeys.has(uniqueName)) continue;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    const maxRank = entry.mod.rankCap ?? 0;
    missing.push({
      ...buildParsedItemFromDb(uniqueName, entry, noOwnership),
      ...(entry.cardArt ? { cardArt: true as const } : {}),
      category: "mods",
      categoryLabel: "Mod",
      maxRank,
      amount: 0,
      combinedAmount: 0,
      inventoryGroup: "mods",
      partType: entry.isPrime ? "prime" : "normal",
      ducats: null,
      keywords: ["missing"],
      inventoryKey: `${uniqueName}${MISSING_SUFFIX}`,
    });
  }
  return missing;
}

/**
 * Without a loaded inventory every mod would read as unowned, so the missing rows (and the
 * counts that depend on them) wait for it.
 */
export function modCollectionNeedsInventory(
  ownership: ModOwnership,
  inventoryLoaded: boolean,
): boolean {
  return ownership !== "owned" && !inventoryLoaded;
}

/** The missing rows the current ownership choice lists: none unless the inventory is loaded. */
export function missingModItemsFor(
  itemDb: Record<string, ItemDbEntry>,
  ownedMods: ReadonlyArray<Pick<ParsedItem, "internalName" | "name">>,
  ownership: ModOwnership,
  inventoryLoaded: boolean,
): ParsedItem[] {
  if (ownership === "owned" || !inventoryLoaded) return [];
  return buildMissingModItems(itemDb, ownedMods);
}

export function matchesModFilters(
  item: Pick<ParsedItem, "internalName" | "amount">,
  itemDb: Record<string, ItemDbEntry>,
  filters: ModCollectionFilters,
): boolean {
  const owned = (item.amount ?? 0) > 0;
  if (filters.ownership === "owned" && !owned) return false;
  if (filters.ownership === "missing" && owned) return false;
  const entry = itemDb[modDbKey(item.internalName)];
  const mod = entry?.mod;
  if (filters.slot && modSlotOf(entry) !== filters.slot) return false;
  if (filters.rarity && mod?.rarity !== filters.rarity) return false;
  if (filters.set && mod?.set !== filters.set) return false;
  const sources = mod?.sources ?? [];
  if (filters.source && filters.place) {
    // Both chosen: one drop must match both, not a bounty here and a mission there.
    return sources.includes(pairedSourceTag(filters.source, filters.place));
  }
  if (filters.source && !sources.includes(filters.source)) return false;
  if (filters.place && !sources.includes(`${PLACE_TAG_PREFIX}${filters.place}`)) return false;
  return true;
}

/** Filters other than ownership: what the "Clear" button resets and the badge counts. */
export function countActiveModFilters(filters: ModCollectionFilters): number {
  return [filters.slot, filters.rarity, filters.set, filters.source, filters.place].filter(Boolean)
    .length;
}

export interface ModFilterOptions {
  sets: string[];
  places: string[];
}

export function modFilterOptions(itemDb: Record<string, ItemDbEntry>): ModFilterOptions {
  const sets = new Set<string>();
  const places = new Set<string>();
  for (const entry of Object.values(itemDb)) {
    if (!isCollectionMod(entry)) continue;
    if (entry.mod.set) sets.add(entry.mod.set);
    for (const tag of entry.mod.sources) {
      if (tag.startsWith(PLACE_TAG_PREFIX)) places.add(tag.slice(PLACE_TAG_PREFIX.length));
    }
  }
  const byName = (a: string, b: string): number => a.localeCompare(b);
  const bySetLabel = (a: string, b: string): number =>
    modSetLabel(a).localeCompare(modSetLabel(b)) || byName(a, b);
  return { sets: [...sets].sort(bySetLabel), places: [...places].sort(byName) };
}

export interface ModSetProgress {
  set: string;
  owned: number;
  total: number;
}

/** Distinct cards of one set the account holds, for the "Synth 2/4" line. */
export function modSetProgress(
  set: string,
  itemDb: Record<string, ItemDbEntry>,
  ownedMods: ReadonlyArray<Pick<ParsedItem, "internalName" | "amount">>,
): ModSetProgress {
  const members = new Set<string>();
  for (const entry of Object.values(itemDb)) {
    if (isCollectionMod(entry) && entry.mod.set === set && entry.name) {
      members.add(entry.name.toLowerCase());
    }
  }
  const owned = new Set<string>();
  for (const item of ownedMods) {
    if ((item.amount ?? 0) <= 0) continue;
    const entry = itemDb[modDbKey(item.internalName)];
    if (isCollectionMod(entry) && entry.mod.set === set && entry.name) {
      owned.add(entry.name.toLowerCase());
    }
  }
  return { set, owned: owned.size, total: members.size };
}

export function parseModFilters(raw: string | null): ModCollectionFilters {
  if (!raw) return { ...DEFAULT_MOD_FILTERS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_MOD_FILTERS };
    const record = parsed as Record<string, unknown>;
    const text = (key: keyof ModCollectionFilters): string =>
      typeof record[key] === "string" ? (record[key] as string) : "";
    const ownership = record.ownership;
    return {
      ownership:
        ownership === "all" || ownership === "missing" || ownership === "owned"
          ? ownership
          : "owned",
      slot: (MOD_SLOTS as readonly string[]).includes(text("slot")) ? text("slot") : "",
      rarity: (MOD_RARITIES as readonly string[]).includes(text("rarity")) ? text("rarity") : "",
      set: text("set"),
      source: (MOD_SOURCE_KINDS as readonly string[]).includes(text("source"))
        ? text("source")
        : "",
      place: text("place"),
    };
  } catch {
    return { ...DEFAULT_MOD_FILTERS };
  }
}
