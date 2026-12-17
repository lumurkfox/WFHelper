import { performance } from "node:perf_hooks";

import {
  DEFAULT_SCAN_PROFILE,
  SCAN_REST_RATIO,
  type ScanProfile,
} from "../config/shared/scanProfile";

/** One rest never runs longer than this, so a stalled read cannot park a scan. */
export const MAX_REST_MS = 500;

let profile: ScanProfile = DEFAULT_SCAN_PROFILE;

export function setScanProfile(next: ScanProfile): void {
  profile = next;
}

interface ScanPacer {
  /** Call after each chunk. Rests in proportion to the work since the last call;
   *  a full-speed profile returns without waiting. */
  rest(): Promise<void>;
}

/** setTimeout cannot wait less than this: Node rounds shorter delays up to 1 ms.
 *  Rests smaller than it are carried forward instead of slept. */
export const MIN_SLEEP_MS = 1;

const clampBalance = (ms: number) => Math.max(-MAX_REST_MS, Math.min(MAX_REST_MS, ms));

/** The profile is read on every rest, so a change applies to a scan in flight. */
export function createScanPacer(
  now: () => number = () => performance.now(),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): ScanPacer {
  let since = now();
  // Rest still owed. A sleep that ran long leaves it negative, which pays for later rests.
  let owed = 0;
  return {
    async rest() {
      const ratio = SCAN_REST_RATIO[profile];
      if (ratio > 0) {
        owed = clampBalance(owed + Math.max(0, now() - since) * ratio);
        if (owed >= MIN_SLEEP_MS) {
          const start = now();
          await sleep(owed);
          owed = clampBalance(owed - (now() - start));
        }
      }
      since = now();
    },
  };
}
