import { derived, type Readable } from "svelte/store";

import { startupPriceCacheReady, wfmItemsLoadAttempted } from "../lib/startupLoader.js";
import type { OfferingPriceSource } from "../lib/syndicates/offeringValue.js";
import { wfmItems } from "./data.js";
import { getCachedMedian } from "./hydration/hydrationCacheHelpers.js";
import { priceCacheRevision } from "./pricing.js";

/**
 * The renderer's price cache as the Offerings read it. It emits again whenever the
 * startup load finishes, the market catalog arrives or fails to, or the cache takes new prices,
 * so a value derived from it re-reads the cache. Nothing here asks the market.
 */
export const offeringPriceSource: Readable<OfferingPriceSource> = derived(
  [startupPriceCacheReady, wfmItems, wfmItemsLoadAttempted, priceCacheRevision],
  ([ready, catalog, attempted]): OfferingPriceSource => ({
    // A row has no slug to look up until the catalog is in, so it waits for the first
    // catalog attempt; after a failed one it settles to a dash and recovers on arrival.
    loaded: ready && (attempted || Object.keys(catalog).length > 0),
    priceOf: getCachedMedian,
  }),
);
