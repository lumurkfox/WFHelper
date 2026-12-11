import { get } from "svelte/store";

import { tr } from "../i18n.js";
import { invoke, tradeInvoke } from "../ipc.js";
import { isIpcError } from "../ipcGuards.js";
import { log } from "../log.js";
import { marketViewState, setMarketViewState } from "../../stores/market.js";
import { addToast } from "../../stores/toasts.js";
import type { WfmStatus } from "../../types/market.js";
import { classifyWfmStatusFailure, WFM_STATUS_FAILURE_TOAST_KEYS } from "./statusFailure.js";

/** Manual presence pick. Shared so the Market tab and the titlebar pill cannot
 *  drift on what a pick does to the auto rules. The store never takes the pick
 *  itself: success and refusal alike re-read what main last had confirmed. */
export async function setWfmStatus(status: WfmStatus): Promise<void> {
  if (status === get(marketViewState).status) return;
  let failure: string | null = null;
  try {
    const result = await tradeInvoke("wfmSetStatus", status);
    if (isIpcError(result)) failure = result.error;
  } catch (error) {
    log.error("[Market] setStatus failed:", error);
    failure = error instanceof Error ? error.message : String(error);
  }
  if (failure !== null) {
    // The raw transport detail is for the log; the player gets the cause and what to do.
    log.warn("[Market] status change refused:", failure);
    const kind = classifyWfmStatusFailure(failure);
    addToast({
      level: "warning",
      title: get(tr)("market.statusNotChangedTitle"),
      message: get(tr)(WFM_STATUS_FAILURE_TOAST_KEYS[kind]),
      durationMs: 10000,
    });
  }
  // The store takes main's confirmed state: it equals the pick when the pick
  // landed, and whatever was last confirmed when it failed or a newer pick won.
  await refreshWfmPresence();
}

/** Pulls the authoritative presence from main. It seeds from the public profile
 *  (`/v2/me` omits status) and knows how long the current status is still held. */
export async function refreshWfmPresence(): Promise<void> {
  try {
    const presence = await invoke("wfmPresenceState");
    setMarketViewState({
      status: presence.status,
      statusExpiresAt: presence.expiresAt,
      statusAutoActive: presence.autoActive,
      statusAwayActive: presence.awayActive,
      statusPushError: presence.pushError,
    });
  } catch (error) {
    log.warn("[Market] presence state failed:", error);
  }
}
