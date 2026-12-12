/** Shape of the generated syndicate rank table
 *  (scripts/syndicates/build-syndicate-ranks.mjs -> src/data/syndicateRanks.json). */

/** "normal" are the six aligned syndicates sharing one daily pool; "openWorld"
 *  each own a pool; "other" is Conclave. */
export type SyndicateKind = "normal" | "openWorld" | "other";

export interface SyndicateSacrificeItem {
  itemType: string;
  count: number;
  /** English name resolved at build time from DE's export dictionary. */
  name: string;
}

interface SyndicateSacrifice {
  credits: number;
  items: SyndicateSacrificeItem[];
}

interface SyndicateTitle {
  /** DE rank; the six aligned syndicates also carry -2 and -1, and never 0. */
  level: number;
  name: string;
  minStanding: number;
  maxStanding: number;
  /** Absent where ranking up costs only standing (Ventkids). Never use absence
   *  for a cost nobody knows yet; set `costUnknown` instead. */
  sacrifice?: SyndicateSacrifice;
  /** The rank-up cost is not known yet (community data), so the planner must
   *  say so instead of treating the rank as free. */
  costUnknown?: true;
}

/** Game-language names by tag; titles are keyed by rank level. */
export type SyndicateNames = Record<string, { name: string; titles: Record<string, string> }>;

/** In-game name a syndicate gives the credits in its sacrifice. Fornax calls
 *  them Bits: same balance, its own label and coin. */
type SyndicateCostCurrency = "credits" | "bits";

export interface SyndicateMeta {
  tag: string;
  name: string;
  wikiPage: string;
  kind: SyndicateKind;
  dailyBin: string;
  /** Raw-inventory field holding today's remaining pool for this bin. */
  dailyField: string;
  /** Other tags this one is aligned with; negative factors are enemies. */
  alignments?: Record<string, number>;
  /** Absent means the sacrifice reads as plain credits. */
  costCurrency?: SyndicateCostCurrency;
  /** One-time cost of joining, paid before the rank 1 sacrifice. */
  initiation?: SyndicateSacrifice;
  titles: SyndicateTitle[];
}
