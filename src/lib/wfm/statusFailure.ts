import type { MessageKey } from "../i18n.js";

/** Why a warframe.market status change failed, in words a player can act on.
 *  Main hands over raw transport errors ("Unexpected server response: 403");
 *  those stay in the log, and the UI shows one of these causes instead. */
export type WfmStatusFailureKind =
  | "blocked"
  | "signedOut"
  | "offline"
  | "timeout"
  | "rateLimited"
  | "unknown";

// Order matters: a timeout can also carry a network code (ETIMEDOUT), and the
// HTTP status is the most specific signal, so it is checked first.
const RULES: ReadonlyArray<[WfmStatusFailureKind, RegExp]> = [
  ["blocked", /\b403\b|cloudflare|cf-mitigated|challenge/i],
  ["signedOut", /\b401\b|not logged in|unauthori[sz]ed|signIn:error|signed out/i],
  ["rateLimited", /\b429\b|rate.?limit|too many requests/i],
  ["timeout", /time[ds]? ?out|timeout|ETIMEDOUT/i],
  [
    "offline",
    /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ENETDOWN|getaddrinfo|socket hang up|network/i,
  ],
];

export function classifyWfmStatusFailure(raw: string | null | undefined): WfmStatusFailureKind {
  const text = raw ?? "";
  for (const [kind, pattern] of RULES) {
    if (pattern.test(text)) return kind;
  }
  return "unknown";
}

/** Short cause, shown after "Reason:" next to a failed automatic change. */
export const WFM_STATUS_FAILURE_REASON_KEYS: Record<WfmStatusFailureKind, MessageKey> = {
  blocked: "market.statusFailReasonBlocked",
  signedOut: "market.statusFailReasonSignedOut",
  offline: "market.statusFailReasonOffline",
  timeout: "market.statusFailReasonTimeout",
  rateLimited: "market.statusFailReasonRateLimited",
  unknown: "market.statusFailReasonUnknown",
};

/** Cause plus the next step, shown in the toast when a manual pick fails. */
export const WFM_STATUS_FAILURE_TOAST_KEYS: Record<WfmStatusFailureKind, MessageKey> = {
  blocked: "market.statusFailBlocked",
  signedOut: "market.statusFailSignedOut",
  offline: "market.statusFailOffline",
  timeout: "market.statusFailTimeout",
  rateLimited: "market.statusFailRateLimited",
  unknown: "market.statusFailUnknown",
};
