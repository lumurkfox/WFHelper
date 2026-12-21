import { writable } from "svelte/store";

import {
  sanitizeNavigationHotkeys,
  type NavigationHotkeyBinding,
} from "../lib/navigationHotkeys.js";
import { readStoredJson, writeStorage } from "../lib/persistence.js";
import type { SidebarViewName } from "../lib/viewRegistry.js";
import type { MarketTab } from "../types/market.js";
import { currentView } from "./app.js";
import { setMarketViewState } from "./market.js";
import { settingsCategory, type SettingsCategory } from "./preferences.js";
import { setRelicFilter } from "./relics.js";

const STORAGE_KEY = "wf_nav_hotkeys_v1";

function createNavigationHotkeysStore() {
  const initial = readStoredJson<NavigationHotkeyBinding[]>(
    STORAGE_KEY,
    sanitizeNavigationHotkeys,
    () => [],
  );
  const store = writable<NavigationHotkeyBinding[]>(initial);

  const commit = (value: NavigationHotkeyBinding[]): NavigationHotkeyBinding[] => {
    const next = sanitizeNavigationHotkeys(value);
    writeStorage(STORAGE_KEY, JSON.stringify(next));
    return next;
  };

  return {
    subscribe: store.subscribe,
    set(value: NavigationHotkeyBinding[]): void {
      store.set(commit(value));
    },
    update(fn: (current: NavigationHotkeyBinding[]) => NavigationHotkeyBinding[]): void {
      store.update((current) => commit(fn(current)));
    },
    replaceFromStorage(raw: NavigationHotkeyBinding[]): void {
      store.set(sanitizeNavigationHotkeys(raw));
    },
  };
}

export const navigationHotkeys = createNavigationHotkeysStore();

/** True while the user is recording a shortcut inside the hotkeys modal. */
export const hotkeyRecordingActive = writable(false);

interface PendingSubtabNavigation {
  view: SidebarViewName;
  subtab: string;
  nonce: number;
}

export const pendingSubtabNavigation = writable<PendingSubtabNavigation | null>(null);

let navNonce = 0;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    navigationHotkeys.replaceFromStorage(
      readStoredJson<NavigationHotkeyBinding[]>(STORAGE_KEY, sanitizeNavigationHotkeys, () => []),
    );
  });
}

export function navigateToSection(view: SidebarViewName, subtab = ""): void {
  if (subtab) {
    if (view === "market") {
      setMarketViewState({ typeTab: subtab as MarketTab });
    } else if (view === "relics") {
      setRelicFilter({ tierFilter: subtab });
    } else if (view === "settings") {
      settingsCategory.set(subtab as SettingsCategory);
    } else {
      navNonce += 1;
      pendingSubtabNavigation.set({ view, subtab, nonce: navNonce });
    }
  } else {
    pendingSubtabNavigation.set(null);
  }
  currentView.set(view);
}
