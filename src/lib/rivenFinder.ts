import {
  buildMarketAlertWhisper,
  formatRivenDisplayName,
} from "../../config/shared/marketAlertTypes.js";
import { titleFromSlug } from "../../config/shared/wfm.js";
import { polarityToWfm } from "../../config/shared/wfmRivenVocabulary.js";
import type { WfmRivenListing } from "../types/ipc.js";

export type RivenFinderType = "" | "3p1n" | "2p1n" | "2p" | "3p";

export const RIVEN_FINDER_TYPES: readonly RivenFinderType[] = ["", "3p1n", "2p1n", "2p", "3p"];

/** Returns how many positive and negative attribute slots match a riven shape. */
export function rivenFinderSlotCounts(type: RivenFinderType): {
  positives: number;
  negatives: number;
} {
  switch (type) {
    case "2p1n":
      return { positives: 2, negatives: 1 };
    case "2p":
      return { positives: 2, negatives: 0 };
    case "3p":
      return { positives: 3, negatives: 0 };
    case "":
    case "3p1n":
      return { positives: 3, negatives: 1 };
  }
}

/** Returns true when a listing's buff/curse count matches the chosen riven shape. */
export function matchesRivenFinderType(
  stats: ReadonlyArray<{ positive: boolean }>,
  type: RivenFinderType,
): boolean {
  if (!type) return true;
  let pos = 0;
  let neg = 0;
  for (const stat of stats) {
    if (stat.positive) pos += 1;
    else neg += 1;
  }
  switch (type) {
    case "3p1n":
      return pos === 3 && neg === 1;
    case "2p1n":
      return pos === 2 && neg === 1;
    case "2p":
      return pos === 2 && neg === 0;
    case "3p":
      return pos === 3 && neg === 0;
  }
}

/** Returns true when a listing's polarity matches the selected filter polarity. */
export function matchesRivenPolarity(
  listingPolarity: string | null | undefined,
  selectedPolarity: string,
): boolean {
  if (!selectedPolarity) return true;
  return polarityToWfm(listingPolarity) === selectedPolarity;
}

/** Uses the alert-style whisper from main, falling back to the same formatter locally. */
export function rivenListingWhisper(
  listing: WfmRivenListing,
  selectedWeapon: string,
): string | undefined {
  if (listing.whisper) return listing.whisper;
  if (
    listing.buyoutPrice == null ||
    listing.buyoutPrice <= 0 ||
    !listing.seller ||
    listing.seller === "Unknown"
  ) {
    return undefined;
  }
  const weaponDisplayName = listing.weaponUrlName
    ? titleFromSlug(listing.weaponUrlName)
    : selectedWeapon;
  const rivenDisplayName = formatRivenDisplayName(weaponDisplayName, listing.rivenName);
  return buildMarketAlertWhisper({
    seller: listing.seller,
    itemName: rivenDisplayName,
    platinum: listing.buyoutPrice,
    action: "buy",
  });
}
