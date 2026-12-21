import { isCollectionEntry } from "../../../config/shared/modInfo.js";
import type { ItemDbEntry, ParsedItem } from "../../types/inventory.js";
import type { InventoryFilterTab } from "../inventoryMarket.js";
import { isFounderItem } from "../masteryCategories.js";
import { buildParsedItemFromDb } from "../parsedItemFromDb.js";
import { CATEGORIES, MODULAR_PART_PATH } from "./itemClassification.js";
import {
  buildMissingModItems,
  MISSING_SUFFIX,
  modDbKey,
  ownedCollectionMods,
} from "./modCollection.js";
import { normalizeRank } from "./rankExtraction.js";

interface MissingItemsOptions {
  itemDb: Record<string, ItemDbEntry>;
  tab: InventoryFilterTab;
  enabled: boolean;
  inventoryLoaded: boolean;
  hideFounder: boolean;
  enabledSources?: ReadonlySet<string> | undefined;
}

const categories = new Map(CATEGORIES.map(({ cat, label }) => [cat, label]));

function isModularPart(path: string): boolean {
  // Complete amps and companion weapons can share a directory with loose parts.
  if (/\/(?:OperatorAmps?|OperatorAmplifiers?)\//i.test(path)) {
    return /\/(?:Barrels?|Chassis|Grips?|Prisms?|Scaffolds?|Braces?)\/|(?:Barrel|Prism|Scaffold|Brace)$/i.test(
      path,
    );
  }
  if (/\/(?:MoaPets|ZanukaPets)\//i.test(path)) return /PetParts?\//i.test(path);
  return MODULAR_PART_PATH.test(path) || /\/(?:InfZaw|ModularPistol|ModularPrimary)/i.test(path);
}

function ownedIdentities(owned: readonly ParsedItem[]) {
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const item of owned) {
    if ((item.amount ?? 1) <= 0 || item.inventoryGroup === "full_sets") continue;
    keys.add(modDbKey(item.internalName));
    if (item.uniqueName) keys.add(item.uniqueName);
    names.add(item.name.trim().toLowerCase());
    if (item.displayName) names.add(item.displayName.trim().toLowerCase());
  }
  return { keys, names };
}

function buildMissingEquipment(
  items: readonly ParsedItem[],
  owned: readonly ParsedItem[],
  hideFounder: boolean,
): ParsedItem[] {
  const { keys, names } = ownedIdentities(owned);

  const rows: ParsedItem[] = [];
  for (const item of items) {
    const { uniqueName, name } = item;
    if (item.currentlyOwned !== false || !uniqueName || keys.has(uniqueName)) continue;
    if (isModularPart(uniqueName) || (hideFounder && isFounderItem(name))) continue;
    const nameKey = name.trim().toLowerCase();
    if (!nameKey || names.has(nameKey)) continue;
    if (item.displayName && names.has(item.displayName.trim().toLowerCase())) continue;
    keys.add(uniqueName);
    names.add(nameKey);
    const category = item.category.toLowerCase();
    rows.push({
      ...item,
      internalName: uniqueName,
      inventoryKey: `${uniqueName}${MISSING_SUFFIX}`,
      inventoryGroup: "equipment",
      category,
      categoryLabel: categories.get(category) ?? item.category,
      partType: item.isPrime ? "prime" : "normal",
      amount: 0,
      combinedAmount: 0,
      rank: 0,
      favorite: false,
      equipped: false,
      equippedIn: [],
      leveledUp: false,
      ducats: null,
      keywords: [...(item.keywords ?? []), "missing"],
    });
  }
  return rows;
}

const EXCLUDED_ARCANE = /conclave|pvp|placeholder|(?:^|[\s/_-])test/i;

function buildMissingArcanes(
  itemDb: Record<string, ItemDbEntry>,
  owned: readonly ParsedItem[],
): ParsedItem[] {
  const { keys, names } = ownedIdentities(owned);
  // A ranked copy can have a different display name from its catalog entry.
  for (const key of keys) {
    const name = itemDb[key]?.name;
    if (name) names.add(name.trim().toLowerCase());
  }
  const candidates = new Map<string, [string, ItemDbEntry]>();
  for (const [uniqueName, entry] of Object.entries(itemDb)) {
    if (entry.category !== "Arcanes" && entry.category !== "Arcane") continue;
    const name = entry.name?.trim().toLowerCase();
    if (!uniqueName || !name || keys.has(uniqueName) || names.has(name)) continue;
    if (entry.nameIsFallback || entry.isBuildComponent || !isCollectionEntry(entry)) {
      continue;
    }
    const identity = `${uniqueName} ${entry.name} ${entry.type ?? ""}`;
    if (EXCLUDED_ARCANE.test(identity) || /Test(?:[A-Z]|\b)/.test(identity)) continue;
    // Arcane Steadfast's Listener entries share the collectible's name.
    const existing = candidates.get(name);
    if (existing && (!existing[0].endsWith("Listener") || uniqueName.endsWith("Listener"))) {
      continue;
    }
    candidates.set(name, [uniqueName, entry]);
  }

  const noOwnership = new Map<string, number>();
  return Array.from(candidates.values(), ([uniqueName, entry]) => ({
    ...buildParsedItemFromDb(uniqueName, entry, noOwnership),
    ...(entry.cardArt ? { cardArt: true as const } : {}),
    inventoryKey: `${uniqueName}${MISSING_SUFFIX}`,
    inventoryGroup: "arcanes",
    category: "arcanes",
    categoryLabel: "Arcane",
    maxRank: normalizeRank({}, "arcanes", entry).maxRank,
    amount: 0,
    combinedAmount: 0,
    partType: "normal",
    ducats: null,
    keywords: ["missing"],
  }));
}

export function createMissingItemsSelector() {
  let arcanes:
    | { itemDb: Record<string, ItemDbEntry>; owned: readonly ParsedItem[]; rows: ParsedItem[] }
    | undefined;
  let mods:
    | { itemDb: Record<string, ItemDbEntry>; owned: readonly ParsedItem[]; rows: ParsedItem[] }
    | undefined;
  let equipment:
    | {
        items: readonly ParsedItem[];
        owned: readonly ParsedItem[];
        hideFounder: boolean;
        rows: ParsedItem[];
      }
    | undefined;

  function getArcanes(
    itemDb: Record<string, ItemDbEntry>,
    owned: readonly ParsedItem[],
  ): ParsedItem[] {
    if (arcanes?.itemDb !== itemDb || arcanes.owned !== owned) {
      arcanes = { itemDb, owned, rows: buildMissingArcanes(itemDb, owned) };
    }
    return arcanes.rows;
  }

  function getMods(
    itemDb: Record<string, ItemDbEntry>,
    owned: readonly ParsedItem[],
  ): ParsedItem[] {
    if (mods?.itemDb !== itemDb || mods.owned !== owned) {
      mods = {
        itemDb,
        owned,
        rows: buildMissingModItems(itemDb, ownedCollectionMods(owned, itemDb)),
      };
    }
    return mods.rows;
  }

  function getEquipment(
    items: readonly ParsedItem[],
    owned: readonly ParsedItem[],
    hideFounder: boolean,
  ): ParsedItem[] {
    if (
      equipment?.items !== items ||
      equipment.owned !== owned ||
      equipment.hideFounder !== hideFounder
    ) {
      equipment = {
        items,
        owned,
        hideFounder,
        rows: buildMissingEquipment(items, owned, hideFounder),
      };
    }
    return equipment.rows;
  }

  return (
    items: readonly ParsedItem[] | undefined,
    owned: readonly ParsedItem[],
    { tab, enabled, inventoryLoaded, hideFounder, itemDb, enabledSources }: MissingItemsOptions,
  ): ParsedItem[] => {
    if (!enabled || !inventoryLoaded) return [];
    if (tab === "arcanes") {
      return getArcanes(itemDb, owned);
    }
    if (tab === "everything") {
      const combined: ParsedItem[] = [];
      if ((!enabledSources || enabledSources.has("equipment")) && items) {
        combined.push(...getEquipment(items, owned, hideFounder));
      }
      if (!enabledSources || enabledSources.has("arcanes")) {
        combined.push(...getArcanes(itemDb, owned));
      }
      if (!enabledSources || enabledSources.has("mods")) {
        combined.push(...getMods(itemDb, owned));
      }
      return combined;
    }
    if (tab !== "equipment" || !items) return [];
    return getEquipment(items, owned, hideFounder);
  };
}
