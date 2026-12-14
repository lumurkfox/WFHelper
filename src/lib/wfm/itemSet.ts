import { formatWfmAssetUrl, isWfmSlug, titleFromSlug } from "../../../config/shared/wfm.js";
import { invoke } from "../ipc.js";
import { createSingleFlightMap } from "./requestPolicy.js";

/** One tradable member of a warframe.market set: the set itself or a part. */
interface ItemSetMember {
  slug: string;
  name: string;
  thumb: string | null;
  gameRef: string | null;
  /** How many of this part one set takes; 1 for the set itself. */
  quantityInSet: number;
  isRoot: boolean;
}

/** What the Browse switcher draws for one set member. */
export interface SetChip {
  slug: string;
  /** Short label: the part name without the words every part shares. */
  label: string;
  /** Full item label, for the tooltip and screen readers. */
  fullLabel: string;
  thumb: string | null;
  fallbackSrc: string | null;
  quantityInSet: number;
  owned: number;
  isRoot: boolean;
}

export interface ItemSet {
  setSlug: string;
  /** The set first, then its parts in warframe.market's order. */
  members: ItemSetMember[];
}

/** A set never changes within a session, so members share one cached answer. */
const setCache = new Map<string, ItemSet>();
const notSetSlugs = new Set<string>();
const inFlight = createSingleFlightMap<string, ItemSet | null>();

function toMember(raw: unknown): ItemSetMember | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  // A slug Browse cannot load would fail its order fetch, whose recovery clears every book.
  if (typeof item.slug !== "string" || !isWfmSlug(item.slug)) return null;
  const isRoot = item.setRoot === true;
  const quantity = item.quantityInSet;
  if (!isRoot && (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1)) {
    return null;
  }
  const en = (item.i18n as { en?: Record<string, unknown> } | undefined)?.en ?? {};
  const name = typeof en.name === "string" && en.name.trim() ? en.name : titleFromSlug(item.slug);
  return {
    slug: item.slug,
    name,
    thumb: formatWfmAssetUrl(en.thumb ?? en.icon ?? null),
    gameRef: typeof item.gameRef === "string" && item.gameRef ? item.gameRef : null,
    quantityInSet: isRoot ? 1 : (quantity as number),
    isRoot,
  };
}

/**
 * What a v2 set body says. `not-set` is the one shape an item in no set
 * answers with: itself alone, no root. Anything else short of one root and 2+
 * parts contradicts itself, so it is `malformed` and never remembered.
 */
type ItemSetAnswer = { kind: "set"; set: ItemSet } | { kind: "not-set" } | { kind: "malformed" };

export function parseItemSet(body: unknown, requestedSlug: string): ItemSetAnswer {
  const items = (body as { data?: { items?: unknown } } | null)?.data?.items;
  if (!Array.isArray(items)) return { kind: "malformed" };
  const members: ItemSetMember[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const member = toMember(raw);
    // A repeated slug would also break the switcher's keyed list.
    if (!member || seen.has(member.slug)) return { kind: "malformed" };
    seen.add(member.slug);
    members.push(member);
  }
  if (!seen.has(requestedSlug)) return { kind: "malformed" };
  const roots = members.filter((member) => member.isRoot);
  const parts = members.filter((member) => !member.isRoot);
  if (roots.length === 0 && parts.length === 1) return { kind: "not-set" };
  if (roots.length !== 1 || parts.length < 2) return { kind: "malformed" };
  return { kind: "set", set: { setSlug: roots[0].slug, members: [roots[0], ...parts] } };
}

/** Synchronous read, so switching between members of a known set never flickers. */
export function getCachedItemSet(slug: string): ItemSet | null {
  return setCache.get(slug) ?? null;
}

/** A member of any set seen this session, by its lowercased English name. */
export function findCachedSetMember(nameKey: string): ItemSetMember | null {
  for (const set of setCache.values()) {
    const member = set.members.find((entry) => entry.name.toLowerCase() === nameKey);
    if (member) return member;
  }
  return null;
}

/** The set `slug` belongs to, or null when it is in none or warframe.market is unreachable. */
export function fetchItemSet(slug: string): Promise<ItemSet | null> {
  const cached = setCache.get(slug);
  if (cached) return Promise.resolve(cached);
  if (notSetSlugs.has(slug)) return Promise.resolve(null);
  return inFlight.run(slug, async () => {
    let response;
    try {
      response = await invoke("wfmPublicGet", { lookup: "set", slug });
    } catch {
      return null;
    }
    // Only a 404 or a well-formed answer is final; a block, a rate limit or a
    // garbled body leaves the next pick free to ask again.
    if (response.status === 404) {
      notSetSlugs.add(slug);
      return null;
    }
    if (response.status === null || response.status < 200 || response.status >= 300) return null;
    const answer = parseItemSet(response.body, slug);
    if (answer.kind === "not-set") notSetSlugs.add(slug);
    if (answer.kind !== "set") return null;
    for (const member of answer.set.members) setCache.set(member.slug, answer.set);
    return answer.set;
  });
}

/**
 * The set to show once a lookup for `requestedSlug` settles while `selectedSlug`
 * is on screen. A sibling's answer may have cached the selected item's set, and
 * a failed lookup never hides a set that is already known.
 */
export function settledItemSet(
  selectedSlug: string | null,
  requestedSlug: string,
  result: ItemSet | null,
  shown: ItemSet | null,
): ItemSet | null {
  if (!selectedSlug) return shown;
  return getCachedItemSet(selectedSlug) ?? (selectedSlug === requestedSlug ? result : shown);
}

/**
 * Slugs warframe.market may use for an English item name, for a saved name the
 * catalog no longer lists. It spells "&" as "and" ("Silva & Aegis Prime Set" ->
 * "silva_and_aegis_prime_set"), so that spelling comes first.
 */
export function slugCandidatesFromItemName(name: string): string[] {
  const slug = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const candidates = [slug(name.replace(/\s*&\s*/g, " and ")), slug(name)];
  return [...new Set(candidates)].filter((candidate) => isWfmSlug(candidate));
}

/** Whole sets the owned parts make up: the scarcest part, per the copies a set takes. */
export function setsFromParts(parts: Array<{ owned: number; quantityInSet: number }>): number {
  if (parts.length === 0) return 0;
  return Math.min(...parts.map((part) => Math.floor(part.owned / Math.max(1, part.quantityInSet))));
}

/** Drops every cached answer between tests. */
export function resetItemSetCacheForTest(): void {
  setCache.clear();
  notSetSlugs.clear();
}

/**
 * Part labels without the words every part shares: "Banshee Prime Neuroptics
 * Blueprint" becomes "Neuroptics Blueprint". Labels keep their full text when
 * stripping would leave one empty, so a part named after the set stays readable.
 */
export function shortPartLabels(labels: string[]): string[] {
  if (labels.length < 2) return labels;
  const words = labels.map((label) => label.trim().split(/\s+/));
  let shared = 0;
  const shortest = Math.min(...words.map((parts) => parts.length));
  while (
    shared < shortest &&
    words.every((parts) => parts[shared].toLowerCase() === words[0][shared].toLowerCase())
  ) {
    shared += 1;
  }
  if (shared === 0 || words.some((parts) => parts.length <= shared)) return labels;
  return words.map((parts) => parts.slice(shared).join(" "));
}
