import { get } from "svelte/store";

import { tr } from "../i18n.js";
import { invoke, tradeInvoke } from "../ipc.js";
import { isIpcError } from "../ipcGuards.js";
import { log } from "../log.js";
import { marketViewState, setMarketViewState } from "../../stores/market.js";
import { addToast } from "../../stores/toasts.js";
import type { WfmStatus } from "../../types/market.js";

/** Manual presence pick. Shared so the Market tab and the titlebar pill cannot
 *  drift on what a pick does to the auto rules. The store only moves once
 *  warframe.market accepted the pick; a refusal says so and re-reads the real one. */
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
  if (failure === null) {
    // Main broadcasts the authoritative state (hold expiry) right after.
    setMarketViewState({
      status,
      statusAutoActive: false,
      statusAwayActive: false,
      statusPushError: null,
    });
    return;
  }
  addToast({
    level: "warning",
    title: get(tr)("market.statusNotChangedTitle"),
    message: get(tr)("market.statusNotChanged", { error: failure }),
    durationMs: 10000,
  });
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
