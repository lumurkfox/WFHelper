import type { VendorCadence } from "./syndicateWikiTypes";
import { nextVendorRotationMs } from "./vendorRotation";

const HOUR_MS = 60 * 60_000;

/** Next boundary strictly after `nowMs` (an instant on a boundary gets the following one);
 *  null for a static group or an unverified anchor, where the UI shows the cadence only. */
export function nextRotationAt(cadence: VendorCadence, nowMs: number): number | null {
  if (cadence.kind === "static" || cadence.anchor === null) return null;
  return nextVendorRotationMs(nowMs, Date.parse(cadence.anchor), cadence.periodHours * HOUR_MS);
}

/** Cycles since the anchor, negative before it; null when there is no verified anchor. */
export function currentRotationIndex(cadence: VendorCadence, nowMs: number): number | null {
  if (cadence.kind === "static" || cadence.anchor === null) return null;
  return Math.floor((nowMs - Date.parse(cadence.anchor)) / (cadence.periodHours * HOUR_MS));
}
