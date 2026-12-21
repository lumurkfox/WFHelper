export type WfmRivenUnavailableReason =
  | "rate-limited"
  | "queue-full"
  | "clearance-empty"
  | "challenge"
  | "timeout"
  | "refused"
  | "server-error"
  | "failed";

export interface WfmRivenUnavailableDetail {
  reason: WfmRivenUnavailableReason;
  httpStatus?: number;
  retryAfterSec?: number;
}

/** Stable code main puts where a player-facing riven-search failure goes (alert
 *  lastError, test-fire error). The renderer maps it to localized copy; any other
 *  string is shown as is. */
export const WFM_RIVEN_UNAVAILABLE = "wfm-riven-unavailable";

/** warframe.market's own riven auction search for a weapon family. */
export function rivenMarketSearchUrl(weaponSlug: string): string {
  return `https://warframe.market/auctions/search?type=riven&weapon_url_name=${encodeURIComponent(weaponSlug)}`;
}
