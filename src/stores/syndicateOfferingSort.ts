import { persistedString } from "../lib/persistence.js";
import { OFFERING_SORTS, type OfferingSort } from "../lib/syndicates/offeringValue.js";

/** How the Offerings list is ordered; Rank keeps the grouped-by-rank layout. */
export const syndicateOfferingSort = persistedString<OfferingSort>(
  "syndicates-offering-sort",
  OFFERING_SORTS,
  "rank",
);
