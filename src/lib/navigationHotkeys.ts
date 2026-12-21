import type { MessageKey } from "./i18n.js";
import { INVENTORY_FILTERS } from "./inventoryMarket.js";
import {
  EQUIPMENT_CATEGORY_LABEL_KEYS,
  EQUIPMENT_CATEGORY_ORDER,
} from "./inventory/foundryResources.js";
import { SIDEBAR_VIEW_ORDER, VIEW_LABEL_KEYS, type SidebarViewName } from "./viewRegistry.js";

interface NavigationSubtabDef {
  key: string;
  labelKey: MessageKey;
}

interface NavigationSectionDef {
  view: SidebarViewName;
  labelKey: MessageKey;
  subtabs: readonly NavigationSubtabDef[];
}

export interface NavigationHotkeyBinding {
  id: string;
  view: SidebarViewName;
  subtab: string;
  hotkey: string;
}

const MAX_BINDINGS = 64;
const MAX_HOTKEY_LENGTH = 64;

const SUBTABS_BY_VIEW: Record<SidebarViewName, readonly NavigationSubtabDef[]> = {
  dashboard: [],
  inventory: INVENTORY_FILTERS.map(({ key, labelKey }) => ({ key, labelKey })),
  foundry: [
    { key: "all", labelKey: "common.all" },
    { key: "status:in-progress", labelKey: "common.inProgress" },
    ...EQUIPMENT_CATEGORY_ORDER.map((cat) => ({
      key: `cat:${cat}`,
      labelKey: EQUIPMENT_CATEGORY_LABEL_KEYS[cat],
    })),
  ],
  mastery: [
    { key: "collection", labelKey: "mastery.viewCollection" },
    { key: "roadmap", labelKey: "mastery.viewRoadmap" },
    { key: "planned", labelKey: "mastery.viewPlanned" },
    { key: "codex", labelKey: "mastery.viewCodex" },
    { key: "incarnon", labelKey: "mastery.viewIncarnon" },
  ],
  stats: [
    { key: "tracking", labelKey: "profile.tracking" },
    { key: "personal", labelKey: "profile.personal" },
  ],
  world: [
    { key: "world", labelKey: "common.world" },
    { key: "arbis", labelKey: "common.arbitrations" },
    { key: "dailies", labelKey: "dailies.tab" },
    { key: "baro", labelKey: "marketAlerts.kindBaro" },
  ],
  syndicates: [
    { key: "aligned", labelKey: "settings.hotkeys.syndicatesAligned" },
    { key: "openWorlds", labelKey: "settings.hotkeys.syndicatesOpenWorlds" },
    { key: "other", labelKey: "arbi.type.other" },
  ],
  market: [
    { key: "sell", labelKey: "market.tab.sell" },
    { key: "buy", labelKey: "market.tab.buy" },
    { key: "rivens", labelKey: "common.rivens" },
    { key: "browse", labelKey: "market.tab.browse" },
    { key: "alerts", labelKey: "common.alerts" },
  ],
  analytics: [],
  relics: [
    { key: "all", labelKey: "common.all" },
    { key: "Lith", labelKey: "relics.tier.lith" },
    { key: "Meso", labelKey: "relics.tier.meso" },
    { key: "Neo", labelKey: "relics.tier.neo" },
    { key: "Axi", labelKey: "relics.tier.axi" },
    { key: "Requiem", labelKey: "relics.tier.requiem" },
  ],
  wiki: [],
  rivens: [
    { key: "unveiled", labelKey: "rivens.tab.unveiled" },
    { key: "veiled", labelKey: "rivens.tab.veiled" },
    { key: "finder", labelKey: "rivens.tab.finder" },
  ],
  arbi: [
    { key: "arbitrations", labelKey: "common.arbitrations" },
    { key: "profitTaker", labelKey: "pt.tab" },
  ],
  missions: [
    { key: "today", labelKey: "missions.period.today" },
    { key: "7d", labelKey: "missions.period.7d" },
    { key: "30d", labelKey: "analysis.range.30d" },
    { key: "all", labelKey: "analysis.range.all" },
  ],
  settings: [
    { key: "general", labelKey: "settings.tabGeneral" },
    { key: "notifications", labelKey: "settings.notificationsTitle" },
    { key: "inventory", labelKey: "settings.categoryInventory" },
    { key: "overlay", labelKey: "common.overlays" },
    { key: "appearance", labelKey: "common.appearance" },
    { key: "about", labelKey: "settings.aboutTitle" },
  ],
};

export const NAVIGATION_SECTIONS: readonly NavigationSectionDef[] = SIDEBAR_VIEW_ORDER.map(
  (view) => ({
    view,
    labelKey: VIEW_LABEL_KEYS[view],
    subtabs: SUBTABS_BY_VIEW[view],
  }),
);

const KNOWN_VIEWS = new Set<string>(SIDEBAR_VIEW_ORDER);

export function subtabsForView(view: SidebarViewName): readonly NavigationSubtabDef[] {
  return SUBTABS_BY_VIEW[view] ?? [];
}

function normalizeMainKey(key: string): string {
  if (key === " ") return "Space";
  if (key.startsWith("Arrow")) return key.slice(5);
  if (key.length === 1) return key.toUpperCase();
  return key;
}

const IGNORED_MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "OS"]);

export function captureHotkeyFromEvent(e: KeyboardEvent): string | null {
  const key = e.key;
  if (!key || key === "Escape" || IGNORED_MODIFIER_KEYS.has(key)) return null;
  if (key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return null;

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  parts.push(normalizeMainKey(key));
  return parts.join("+");
}

export function matchesHotkeyEvent(hotkey: string, e: KeyboardEvent): boolean {
  const trimmed = hotkey.trim();
  if (!trimmed) return false;
  const parts = trimmed.split("+").filter(Boolean);
  if (parts.length === 0) return false;

  const main = parts[parts.length - 1];
  let needCtrl = false;
  let needAlt = false;
  let needShift = false;
  let needMeta = false;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const mod = parts[i].toLowerCase();
    if (mod === "ctrl" || mod === "control") needCtrl = true;
    else if (mod === "alt") needAlt = true;
    else if (mod === "shift") needShift = true;
    else if (mod === "meta" || mod === "super" || mod === "cmd" || mod === "command") {
      needMeta = true;
    } else {
      return false;
    }
  }

  return (
    e.ctrlKey === needCtrl &&
    e.altKey === needAlt &&
    e.shiftKey === needShift &&
    e.metaKey === needMeta &&
    normalizeMainKey(e.key).toLowerCase() === normalizeMainKey(main).toLowerCase()
  );
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return (
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
    null
  );
}

export function sanitizeNavigationHotkeys(raw: unknown): NavigationHotkeyBinding[] {
  if (!Array.isArray(raw)) return [];
  const out: NavigationHotkeyBinding[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length && out.length < MAX_BINDINGS; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const rawView = typeof record.view === "string" ? record.view : "";
    if (!KNOWN_VIEWS.has(rawView)) continue;
    const view = rawView as SidebarViewName;
    const validSubtabs = subtabsForView(view);
    const rawSubtab = typeof record.subtab === "string" ? record.subtab : "";
    const subtab = validSubtabs.some((s) => s.key === rawSubtab) ? rawSubtab : "";
    const rawHotkey = typeof record.hotkey === "string" ? record.hotkey.trim() : "";
    if (rawHotkey.length > MAX_HOTKEY_LENGTH) continue;
    let id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id || seenIds.has(id)) id = `hk-${i}-${view}-${subtab || "root"}`;
    seenIds.add(id);
    out.push({ id, view, subtab, hotkey: rawHotkey });
  }
  return out;
}
