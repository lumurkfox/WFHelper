/** How hard the inventory-sync game-memory scans may run. Mission-reward reads are
 *  not paced: their inventory copies live only ~20 s.
 *  To add a level, add it here and give it a label in the settings view. */
export const SCAN_PROFILES = ["high", "balanced", "low"] as const;

export type ScanProfile = (typeof SCAN_PROFILES)[number];

/** Full speed: what every scan did before profiles existed. */
export const DEFAULT_SCAN_PROFILE: ScanProfile = "high";

/** Rest after each read, as a multiple of the time the read took. 1 halves the
 *  scan's share of the machine and doubles its length; 3 quarters it. */
export const SCAN_REST_RATIO: Readonly<Record<ScanProfile, number>> = {
  high: 0,
  balanced: 1,
  low: 3,
};

function isScanProfile(value: unknown): value is ScanProfile {
  return typeof value === "string" && (SCAN_PROFILES as readonly string[]).includes(value);
}

export function normalizeScanProfile(value: unknown, fallback: unknown): ScanProfile {
  if (isScanProfile(value)) return value;
  return isScanProfile(fallback) ? fallback : DEFAULT_SCAN_PROFILE;
}

/** What a profile is meant for; the settings view shows these next to each option.
 *  os.totalmem() reports a little under the installed size, so the RAM floors sit
 *  just below 16 and 32 GB. */
const SCAN_PROFILE_FLOORS: Readonly<
  Record<ScanProfile, { minRamGiB: number; minThreads: number }>
> = {
  high: { minRamGiB: 30, minThreads: 12 },
  balanced: { minRamGiB: 14, minThreads: 6 },
  low: { minRamGiB: 0, minThreads: 0 },
};

export interface PcSpecs {
  ramGiB: number;
  threads: number;
  recommendedScanProfile: ScanProfile;
}

/** The fastest profile whose RAM and thread floors this PC meets. Warframe pages
 *  out first on low RAM, and that is what a scan hurts most, so RAM weighs equally. */
export function recommendScanProfile(ramGiB: number, threads: number): ScanProfile {
  for (const profile of SCAN_PROFILES) {
    const floor = SCAN_PROFILE_FLOORS[profile];
    if (ramGiB >= floor.minRamGiB && threads >= floor.minThreads) return profile;
  }
  return "low";
}
