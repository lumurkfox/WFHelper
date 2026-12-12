import type { RelicQuality } from "../../config/shared/relicPlannerView.js";

export type { RelicQuality };

export interface RelicReward {
  name: string;
  displayName?: string;
  uniqueName?: string | null;
  imageUrl?: string | null;
  rarity: string;
  chance: number;
  urlName: string | null;
  wfmId?: string | null;
  ducats: number | null;
}

export interface RelicQualityData {
  uniqueName: string | null;
  rewards: RelicReward[];
}

export interface RelicDropLocation {
  location: string;
  rotation?: string;
  /** Drop chance in percent, matching relic reward chances. */
  chance: number;
}

export interface RelicGroup {
  key: string;
  name: string;
  tier: string;
  code: string;
  vaulted?: boolean;
  /** Undefined when the source has no known locations. */
  dropLocations?: RelicDropLocation[];
  /** Distinct drop locations before the display cap. */
  dropLocationTotal?: number;
  /** Bundled locations are shown and their raw count differs from the downloaded count. */
  dropLocationsOutdated?: true;
  imageUrl: string | null;
  qualities: Partial<Record<RelicQuality, RelicQualityData>>;
  [key: string]: unknown;
}

interface RelicGroupLookup {
  groupKey: string;
  quality: RelicQuality;
}

export interface RelicDatabase {
  groups: Record<string, RelicGroup>;
  byUniqueName: Record<string, RelicGroupLookup>;
}

export interface OwnedQualityCounts {
  intact: number;
  exceptional: number;
  flawless: number;
  radiant: number;
}

export type OwnedCounts = Record<string, OwnedQualityCounts>;
