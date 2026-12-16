import { derived, writable } from "svelte/store";
import { readStorage, writeStorage } from "../lib/persistence.js";
import { parseOwnedRelics } from "../lib/relic/relicInventory.js";
import { inventoryData } from "./data.js";
import {
  DEFAULT_RELIC_PLANNER_FILTERS,
  RELIC_SORT_DIRECTIONS,
  RELIC_SORT_MODES,
  type RelicPlannerFilters,
  type RelicSortDirection,
  type RelicSortMode,
} from "../../config/shared/relicPlannerView.js";
import type { OwnedCounts, RelicDatabase } from "../types/relics.js";

export type {
  RelicQualityMode,
  RelicSortMode,
  RelicVaultedMode,
} from "../../config/shared/relicPlannerView.js";

const RELIC_TAB_KEY = "wf_relics_tab";
const RELIC_TABS = new Set(["all", "Lith", "Meso", "Neo", "Axi", "Requiem"]);

function restoreRelicTab(): string {
  const raw = readStorage(RELIC_TAB_KEY);
  return raw && RELIC_TABS.has(raw) ? raw : "all";
}

const RELIC_SORT_MODE_KEY = "wf_relics_sort_mode";
const RELIC_SORT_DIRECTION_KEY = "wf_relics_sort_direction";

function restoreOneOf<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readStorage(key);
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** The chosen sort survives restarts. A stored "need" sort stays stored even
 *  while no inventory is loaded: the view falls back to tier order for display
 *  (effectiveRelicSortMode) and picks it back up once the inventory arrives. */
function restoreRelicSort(): Pick<RelicPlannerFilters, "sortMode" | "sortDirection"> {
  return {
    sortMode: restoreOneOf<RelicSortMode>(
      RELIC_SORT_MODE_KEY,
      RELIC_SORT_MODES,
      DEFAULT_RELIC_PLANNER_FILTERS.sortMode,
    ),
    sortDirection: restoreOneOf<RelicSortDirection>(
      RELIC_SORT_DIRECTION_KEY,
      RELIC_SORT_DIRECTIONS,
      DEFAULT_RELIC_PLANNER_FILTERS.sortDirection,
    ),
  };
}

export type RelicOwnershipMode = "owned" | "all";

interface RelicViewState extends RelicPlannerFilters {
  tierFilter: string;
  ownershipMode: RelicOwnershipMode;
}

const DEFAULT_RELIC_VIEW_STATE: RelicViewState = {
  ...DEFAULT_RELIC_PLANNER_FILTERS,
  ...restoreRelicSort(),
  tierFilter: restoreRelicTab(),
  ownershipMode: "owned",
};

export const relicDb = writable<RelicDatabase | null>(null);
export const relicViewState = writable<RelicViewState>({ ...DEFAULT_RELIC_VIEW_STATE });
export const relicOwnedCounts = derived(
  [inventoryData, relicDb],
  ([$inventoryData, $relicDb]): OwnedCounts => parseOwnedRelics($inventoryData, $relicDb),
);
export const relicEvRevision = writable<number>(0);

export function setRelicFilter(patch: Partial<RelicViewState>): void {
  if (patch.tierFilter && RELIC_TABS.has(patch.tierFilter)) {
    writeStorage(RELIC_TAB_KEY, patch.tierFilter);
  }
  if (patch.sortMode && RELIC_SORT_MODES.includes(patch.sortMode)) {
    writeStorage(RELIC_SORT_MODE_KEY, patch.sortMode);
  }
  if (patch.sortDirection && RELIC_SORT_DIRECTIONS.includes(patch.sortDirection)) {
    writeStorage(RELIC_SORT_DIRECTION_KEY, patch.sortDirection);
  }
  relicViewState.update((state) => ({ ...state, ...patch }));
}
