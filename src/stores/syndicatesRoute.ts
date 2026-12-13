import { get, readonly, writable } from "svelte/store";
import type { SyndicateWikiEntry } from "../../config/shared/syndicateWikiTypes.js";
import type { DetailSection } from "../lib/syndicates/detail.js";

const routeKey = "syndicates-open";
const returnKey = "syndicates-return";
const sectionKey = "syndicates-section";

function readSection(): DetailSection {
  try {
    const value = sessionStorage.getItem(sectionKey);
    if (value === "ranks" || value === "offerings" || value === "vendor") return value;
  } catch {
    // Storage can be unavailable.
  }
  return "overview";
}

const section = writable<DetailSection>(readSection());
export const syndicateSection = readonly(section);

export function showSection(value: DetailSection) {
  try {
    sessionStorage.setItem(sectionKey, value);
  } catch {
    // Keep the selection in memory.
  }
  section.set(value);
}

/** Pass $syndicateSection in reactive callers. A fallback preserves the saved choice. */
export function resolveSection(
  available: readonly DetailSection[],
  value = get(syndicateSection),
): DetailSection {
  return available.includes(value) ? value : "overview";
}

function readRoute() {
  let tag: string | null = null;
  try {
    tag = sessionStorage.getItem(routeKey);
    const saved: { query?: unknown; scrollTop?: unknown } | null = tag
      ? JSON.parse(sessionStorage.getItem(returnKey) ?? "null")
      : null;
    return {
      tag,
      query: typeof saved?.query === "string" ? saved.query : "",
      scrollTop:
        typeof saved?.scrollTop === "number" && Number.isFinite(saved.scrollTop)
          ? saved.scrollTop
          : 0,
    };
  } catch {
    return { tag, query: "", scrollTop: 0 };
  }
}

const initial = readRoute();
const tag = writable<string | null>(initial.tag);
export const openSyndicate = readonly(tag);
let overview = { query: initial.query, scrollTop: initial.scrollTop };

export function overviewPosition() {
  return overview;
}

export function showSyndicate(value: string | null, query = "", scrollTop = 0) {
  overview = { query, scrollTop };
  try {
    if (value === null) {
      sessionStorage.removeItem(routeKey);
      sessionStorage.removeItem(returnKey);
    } else {
      sessionStorage.setItem(routeKey, value);
      sessionStorage.setItem(returnKey, JSON.stringify(overview));
    }
  } catch {
    // Navigation still works in memory when session storage is unavailable.
  }
  tag.set(value);
}

export function resolveSyndicate<T extends Pick<SyndicateWikiEntry, "tag">>(
  entries: readonly T[],
  value: string | null,
) {
  return entries.find((entry) => entry.tag === value);
}
