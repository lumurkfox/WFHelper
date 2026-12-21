import type { BaroHistory } from "../../../config/shared/baroHistory.js";
import { storeItemPath } from "../../../config/shared/itemPath.js";
import type { MarketStatPoint } from "../../../config/shared/marketStats.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import type { VaultTrader } from "../../types/world.js";
import { toMarketSlug } from "../marketNaming.js";

export interface BaroChartMarker {
  time: number;
  x: number;
  lineY: number;
}

export function resolveUniqueNameForSlug(
  slug: string | null,
  wfmItems: WfmItemsLookup,
): string | null {
  const targetSlug = toMarketSlug(slug ?? "");
  if (!targetSlug) return null;
  for (const entry of Object.values(wfmItems)) {
    if (
      toMarketSlug(entry.url_name) === targetSlug &&
      typeof entry.gameRef === "string" &&
      entry.gameRef.startsWith("/Lotus/")
    ) {
      return storeItemPath(entry.gameRef);
    }
  }
  return null;
}

export function collectBaroVisitTimes(
  uniqueName: string | null,
  history: BaroHistory | null,
  currentTrader?: VaultTrader | null,
  now = Date.now(),
): number[] {
  if (!uniqueName) return [];
  const target = storeItemPath(uniqueName);
  const times = new Set<number>();

  for (const visit of history?.visits ?? []) {
    if (visit.items.some((item) => storeItemPath(item.uniqueName) === target)) {
      times.add(visit.activation);
    }
  }

  for (const entry of history?.lastSeen ?? []) {
    if (storeItemPath(entry.uniqueName) === target) {
      times.add(entry.lastSeen);
    }
  }

  if (currentTrader?.activation) {
    const ts = Date.parse(currentTrader.activation);
    if (
      Number.isFinite(ts) &&
      ts > 0 &&
      ts <= now &&
      currentTrader.inventory?.some(
        (item) => item?.uniqueName && storeItemPath(item.uniqueName) === target,
      )
    ) {
      times.add(ts);
    }
  }

  return [...times].sort((a, b) => a - b);
}

export function projectBaroVisits(
  rows: readonly Pick<MarketStatPoint, "time" | "median">[],
  visitTimes: readonly number[],
  xAt: (index: number) => number,
  priceY: (value: number) => number,
  bucketMs: number,
): BaroChartMarker[] {
  if (rows.length < 2 || visitTimes.length === 0) return [];
  const markers: BaroChartMarker[] = [];
  const seenBuckets = new Set<number>();

  for (const time of visitTimes) {
    const idx = rows.findIndex((row) => row.time <= time && time < row.time + bucketMs);
    if (idx < 0 || seenBuckets.has(idx)) continue;
    seenBuckets.add(idx);
    markers.push({ time, x: xAt(idx), lineY: priceY(rows[idx].median) });
  }

  return markers;
}

export function hasBaroVisitInBucket(
  bucketTime: number,
  visitTimes: readonly number[],
  bucketMs: number,
): boolean {
  return visitTimes.some((t) => t >= bucketTime && t < bucketTime + bucketMs);
}
