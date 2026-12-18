import { get } from "svelte/store";

import { tr } from "./i18n.js";
import { currentView } from "../stores/app.js";
import { pendingMarketAlertHitId, setMarketViewState } from "../stores/market.js";
import { hiddenTabs } from "../stores/sidebarTabs.js";
import { addToast } from "../stores/toasts.js";

/** Opens Market > Alerts, queueing `hitId` for the list to focus. A hidden Market
 *  tab is not opened (the sidebar would bounce the view to inventory), so the
 *  player gets a toast instead and nothing is left queued. */
export function openMarketAlerts(hitId: string | null = null): void {
  if (get(hiddenTabs).has("market")) {
    pendingMarketAlertHitId.set(null);
    addToast({ level: "warning", message: get(tr)("marketAlerts.marketHidden") });
    return;
  }
  pendingMarketAlertHitId.set(hitId);
  setMarketViewState({ typeTab: "alerts" });
  currentView.set("market");
}
