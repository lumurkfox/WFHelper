// Warns while the trade confirmation is still open when the buyer's platinum is
// below what the matched warframe.market listings ask. Uses the same matching
// that later closes the listings, sets included; read-only, closes nothing.

import ctx from "../ipc/context";
import * as tradeNotificationIpc from "../ipc/tradeNotificationIpc";
import { sendDesktopNotificationRaw } from "../ipc/worldStateIpc";
import { isTradeNotificationOverlayEnabled } from "../config/runtime/overlaySettings";
import { tradeNotificationBody, tradeNotificationTitle } from "../config/shared/notifications";
import { priceShortfall } from "../config/shared/tradePrice";
import type { ParsedLogTrade } from "./eeLogMonitor";
import { withScope } from "./logger";
import { matchTradeToOrdersWithCoverage } from "./tradeWfmMatcher";
import * as wfmSession from "./wfmSession";
import { isTradeDialogPending, onTradeDialogOpen } from "./tradeDialogWatch";

const log = withScope("tradePriceCheck");

async function checkTradePrice(trade: ParsedLogTrade, dialog: number): Promise<void> {
  if (trade.type !== "sale") return;
  // Each skip is logged: a missing warning is otherwise impossible to explain from a log.
  if (!wfmSession.getToken()) {
    log.info("[PriceCheck] Skipped - not logged in to warframe.market");
    return;
  }
  const { matches, priceOnly, complete } = await matchTradeToOrdersWithCoverage(trade);
  if (!complete) {
    log.info("[PriceCheck] Skipped - not every traded item matched a priced listing of yours");
    return;
  }
  const shortfall = priceShortfall(trade, [...matches, ...priceOnly], complete);
  if (!shortfall) {
    log.info(
      matches.length + priceOnly.length === 0
        ? "[PriceCheck] Skipped - no listing of yours is priced for this trade"
        : `[PriceCheck] Offer ${trade.platChange}p meets the listing price`,
    );
    return;
  }
  if (!isTradeDialogPending(dialog)) {
    log.info("[PriceCheck] Offer below listing, but the dialog already closed");
    return;
  }

  log.info(
    `[PriceCheck] Offer ${trade.platChange}p below listing ${shortfall.listedPlatinum}p ` +
      `from ${trade.partner}`,
  );
  if (isTradeNotificationOverlayEnabled(ctx.overlaySettings)) {
    tradeNotificationIpc.showTradeNotification(shortfall, "price-low");
  } else if (ctx.overlaySettings.tradeDesktopNotificationsEnabled) {
    const body = `${tradeNotificationBody(shortfall)} (listed ${shortfall.listedPlatinum}p)`;
    sendDesktopNotificationRaw(tradeNotificationTitle("price-low"), body, "trade");
  }
}

export function registerTradePriceCheck(): void {
  onTradeDialogOpen((trade, dialog) => {
    checkTradePrice(trade, dialog).catch((err) => log.warn("[PriceCheck] failed:", String(err)));
  });
}
