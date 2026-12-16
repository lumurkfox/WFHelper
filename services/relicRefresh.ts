import { ITEM_DB_UPDATED, RELIC_DB_UPDATED } from "../config/shared/ipcChannels";

interface RelicRewardLike {
  name: string;
  uniqueName: string | null;
  vaulted: boolean;
}

interface RelicRefreshDeps<T extends RelicRewardLike> {
  getRelicRewardItems: () => T[];
  setRelicItems: (items: T[]) => void;
  applyRelicRewardVaulting: (items: T[]) => boolean;
  onRelicDatabaseChanged: () => void;
  broadcast: (channel: string) => void;
  logError: (message: string, ...args: unknown[]) => void;
}

/**
 * Keeps the reward scanner, item vault state and renderers in step with the relic planner,
 * which is the source of truth for Prime part vault state.
 */
export function createRelicRefresh<T extends RelicRewardLike>(
  deps: RelicRefreshDeps<T>,
): {
  /** Startup: loads the rewards; the renderer refetches items only if vault state moved. */
  syncAtStartup(): void;
  /** Relic data changed: refreshes everything; the item refetch is sent only if vault state moved. */
  onRelicDataUpdated(): void;
  /** Item database rebuilt: refreshes everything and always sends the item refetch. */
  onGameDataRebuilt(): void;
} {
  // True when the rewards moved item vault state, which the renderer only sees after an
  // item database refetch.
  function sync(): boolean {
    try {
      const items = deps.getRelicRewardItems();
      deps.setRelicItems(items);
      return deps.applyRelicRewardVaulting(items);
    } catch (err) {
      deps.logError("[RewardScanner] Failed to load relic items:", (err as Error).message);
      return false;
    }
  }

  function refresh(): boolean {
    const itemsChanged = sync();
    deps.onRelicDatabaseChanged();
    deps.broadcast(RELIC_DB_UPDATED);
    return itemsChanged;
  }

  return {
    syncAtStartup() {
      if (sync()) deps.broadcast(ITEM_DB_UPDATED);
    },
    onRelicDataUpdated() {
      if (refresh()) deps.broadcast(ITEM_DB_UPDATED);
    },
    onGameDataRebuilt() {
      refresh();
      deps.broadcast(ITEM_DB_UPDATED);
    },
  };
}
