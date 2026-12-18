import { beforeEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";

import { openMarketAlerts } from "../../../src/lib/marketAlertsNav.js";
import { tr } from "../../../src/lib/i18n.js";
import { currentView } from "../../../src/stores/app.js";
import { marketViewState, pendingMarketAlertHitId } from "../../../src/stores/market.js";
import { tabVisibility } from "../../../src/stores/sidebarTabs.js";
import { toasts } from "../../../src/stores/toasts.js";

beforeEach(() => {
  tabVisibility.market.set(true);
  currentView.set("rivens");
  pendingMarketAlertHitId.set(null);
  marketViewState.update((state) => ({ ...state, typeTab: "browse" }));
  toasts.set([]);
});

describe("openMarketAlerts", () => {
  it("opens Market > Alerts and queues the hit when Market is visible", () => {
    openMarketAlerts("hit-1");

    expect(get(currentView)).toBe("market");
    expect(get(marketViewState).typeTab).toBe("alerts");
    expect(get(pendingMarketAlertHitId)).toBe("hit-1");
    expect(get(toasts)).toHaveLength(0);
  });

  it("opens Market > Alerts without queueing a hit when none is given", () => {
    openMarketAlerts();

    expect(get(currentView)).toBe("market");
    expect(get(pendingMarketAlertHitId)).toBeNull();
  });

  it("stays put, queues nothing and warns when Market is hidden", () => {
    tabVisibility.market.set(false);
    pendingMarketAlertHitId.set("stale");

    openMarketAlerts("hit-1");

    expect(get(currentView)).toBe("rivens");
    expect(get(marketViewState).typeTab).toBe("browse");
    expect(get(pendingMarketAlertHitId)).toBeNull();
    const [toast] = get(toasts);
    expect(toast?.level).toBe("warning");
    expect(toast?.message).toBe(get(tr)("marketAlerts.marketHidden"));
  });
});
