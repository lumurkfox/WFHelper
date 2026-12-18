import { fromStore } from "svelte/store";
import { toFiniteNumber } from "../../../config/shared/numeric.js";
import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
import { syndicateWiki } from "../../stores/syndicateWiki.js";
import type { RawInventoryData } from "../../types/inventory.js";
import { syndicateSigilUrl } from "../assetUrls.js";
import { DAY_MS, nextDailyResetUtc } from "../format.js";
import { tr } from "../i18n.js";
import { affiliationOf, dailyStandingCap } from "./rankup.js";
import { kahlStatus, simarisStatus } from "./simaris.js";

export type SyndicateTab = "aligned" | "openWorlds" | "other";

const kahlNameKey = "syndicates.kahlName";
const translator = fromStore(tr);
const wiki = fromStore(syndicateWiki);

export function tabOf({ kind }: SyndicateWikiEntry): SyndicateTab {
  if (kind === "aligned") return "aligned";
  return kind === "openWorld" ? "openWorlds" : "other";
}

export function tabCounts(entries: readonly SyndicateWikiEntry[]): Record<SyndicateTab, number> {
  const counts = { aligned: 0, openWorlds: 0, other: 0 };
  for (const entry of entries) counts[tabOf(entry)]++;
  return counts;
}

function normalized(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function displaySyndicateName(entry: SyndicateWikiEntry, kahlName?: string): string {
  return entry.tag === "KahlSyndicate" ? (kahlName ?? entry.name) : entry.name;
}

export function filterSyndicates(
  entries: readonly SyndicateWikiEntry[],
  tab: SyndicateTab,
  query: string,
  kahlName?: string,
) {
  const search = normalized(query.trim());
  if (!search) return entries.filter((entry) => tabOf(entry) === tab);
  const translatedKahlName = kahlName ?? translator.current(kahlNameKey);
  return entries.filter((entry) =>
    normalized(displaySyndicateName(entry, translatedKahlName)).includes(search),
  );
}

export function displayRankTitle(title: string, locale: string): string {
  if (title !== title.toLocaleUpperCase(locale) || !/\p{L}.*\p{L}/su.test(title)) return title;
  return title
    .toLocaleLowerCase(locale)
    .replace(
      /(\p{L}\p{M}*)[\p{L}\p{M}'’]*/gu,
      (word, initial: string) => initial.toLocaleUpperCase(locale) + word.slice(initial.length),
    );
}

interface DailyPool {
  remaining: number;
  cap: number;
  spent: boolean;
}

// Same snapshot boundary as dailiesAuto. Pass the inventoryModifiedAt store value.
export function writtenToday(nowMs: number, mtime?: number | null): boolean {
  return mtime != null && mtime >= nextDailyResetUtc(new Date(nowMs)).getTime() - DAY_MS;
}

function dailyPool(inv: RawInventoryData, value: unknown, fresh: boolean): DailyPool {
  const cap = dailyStandingCap(inv);
  const remaining = fresh ? (toFiniteNumber(value) ?? cap) : cap;
  return { remaining, cap, spent: remaining === 0 };
}

export function alignedPoolStrip(
  inv: RawInventoryData | null,
  nowMs: number,
  mtime?: number | null,
): DailyPool | null {
  return inv && dailyPool(inv, inv.DailyAffiliation, writtenToday(nowMs, mtime));
}

interface CardExtras {
  mtime?: number | null;
  lookup?: Parameters<typeof simarisStatus>[1];
  kahlName?: string;
  rankLocale?: string;
}

interface CardBase {
  tag: string;
  name: string;
  sigilUrl: string | null;
  monogram: string;
  colour: string;
  backgroundColour: string;
  daily: DailyPool | null;
}

export type SyndicateCard = CardBase &
  (
    | { kind: "wiki"; description: string | null; rankCount: number }
    | { kind: "notJoined"; description: string | null }
    | { kind: "milestone"; level: number; rankCount: number }
    | {
        kind: "rankless";
        standing: number;
        cap: number;
        fraction: number;
        target: ReturnType<typeof simarisStatus>["target"];
        scanStatus: "notAccepted" | "accepted" | "scanned";
      }
    | {
        kind: "ranked";
        level: number;
        title: string | null;
        neutral: boolean;
        negative: boolean;
        standing: number;
        tierStart: number;
        tierEnd: number;
        shown: number;
        shownCap: number | null;
        fraction: number;
        maxRank: boolean;
        nextLevel: number | null;
        standingToNext: number;
      }
  );

function progress(value: number, start: number, end: number): number {
  return end > start ? Math.max(0, Math.min(1, (value - start) / (end - start))) : 0;
}

export function buildSyndicateCard(
  entry: SyndicateWikiEntry,
  inv: RawInventoryData | null,
  nowMs: number,
  { mtime, lookup, kahlName, rankLocale }: CardExtras = {},
): SyndicateCard {
  const { tag, kind, ranks, dailyField } = entry;
  const name = displaySyndicateName(entry, kahlName);
  const fresh = writtenToday(nowMs, mtime);
  const base: CardBase = {
    tag,
    name,
    sigilUrl: syndicateSigilUrl(tag),
    monogram:
      name
        .split(/\s+/)
        .map((word) => word.match(/\p{L}/u)?.[0] ?? "")
        .slice(0, 2)
        .join("")
        .toUpperCase() || "?",
    colour: entry.colour ?? "var(--text-muted)",
    backgroundColour: entry.backgroundColour ?? "var(--ui-control-bg)",
    daily:
      inv && dailyField && kind !== "aligned" && kind !== "milestone"
        ? dailyPool(inv, inv[dailyField], fresh)
        : null,
  };
  if (!inv) {
    const rankCount =
      kind === "milestone" ? ranks.length : ranks.filter((rank) => rank.level > 0).length;
    return { ...base, kind: "wiki", description: entry.description, rankCount };
  }
  const affiliation = affiliationOf(inv, tag);
  if (!affiliation) return { ...base, kind: "notJoined", description: entry.description };
  if (kind === "rankless") {
    const status = simarisStatus(inv, lookup);
    const { standing, cap } = status;
    const target = fresh ? status.target : null;
    return {
      ...base,
      kind,
      standing,
      cap,
      fraction: progress(standing, 0, cap),
      target,
      scanStatus: !target?.accepted ? "notAccepted" : target.scans ? "scanned" : "accepted",
    };
  }
  const level = toFiniteNumber(affiliation.Title) ?? 0;
  if (kind === "milestone") {
    return {
      ...base,
      kind,
      level: tag === "KahlSyndicate" ? (kahlStatus(inv, nowMs).rank ?? 0) : level,
      rankCount: ranks.length,
    };
  }

  // DE stores cumulative standing and omits level zero between the bands.
  const current = ranks.find((rank) => rank.level === level);
  const maxRank = level === ranks[ranks.length - 1]?.level;
  const tierStart =
    current?.minStanding ?? ranks.find((rank) => rank.level === level - 1)?.maxStanding ?? 0;
  const tierEnd =
    current?.maxStanding ??
    ranks.find((rank) => rank.level === level + 1)?.minStanding ??
    tierStart;
  const standing = toFiniteNumber(affiliation.Standing) ?? 0;
  const neutral = kind === "aligned" && level === 0;
  const negative = level < 0;
  const shown = level === 0 ? standing : standing - (negative ? tierEnd : tierStart);
  return {
    ...base,
    kind: "ranked",
    level,
    title:
      neutral || !current
        ? null
        : displayRankTitle(current.title, rankLocale ?? wiki.current.data?.locale ?? "en"),
    neutral,
    negative,
    standing,
    tierStart,
    tierEnd,
    shown,
    shownCap: negative ? null : tierEnd - (level === 0 ? 0 : tierStart),
    fraction: progress(standing, tierStart, tierEnd),
    maxRank,
    nextLevel: maxRank ? null : level + 1,
    standingToNext: maxRank ? 0 : Math.max(0, tierEnd - standing),
  };
}
