import {
  BARO_HISTORY_MAX_ITEMS,
  BARO_HISTORY_MAX_VISITS,
  type BaroHistory,
  type BaroHistoryVisit,
} from "../../../config/shared/baroHistory.js";
import { storeItemPath } from "../../../config/shared/itemPath.js";

/** Merge a static historical seed under live Worker data so Worker refreshes
 *  never wipe pre-archive visits, while live records win on any overlap. */
export function mergeBaroHistories(
  seed: BaroHistory | null,
  live: BaroHistory | null,
): BaroHistory | null {
  if (!seed && !live) return null;
  if (!seed) return live;
  if (!live) return seed;

  const visitsByActivation = new Map<number, BaroHistoryVisit>();
  for (const visit of seed.visits) visitsByActivation.set(visit.activation, visit);
  for (const visit of live.visits) visitsByActivation.set(visit.activation, visit);
  const visits = [...visitsByActivation.values()]
    .sort((a, b) => b.activation - a.activation || a.id.localeCompare(b.id))
    .slice(0, BARO_HISTORY_MAX_VISITS);

  const lastSeenByName = new Map<string, BaroHistory["lastSeen"][number]>();
  for (const entry of seed.lastSeen) {
    lastSeenByName.set(storeItemPath(entry.uniqueName), entry);
  }
  for (const entry of live.lastSeen) {
    const key = storeItemPath(entry.uniqueName);
    const prev = lastSeenByName.get(key);
    if (!prev || entry.lastSeen >= prev.lastSeen) {
      lastSeenByName.set(key, entry);
    }
  }
  const lastSeen = [...lastSeenByName.values()]
    .sort((a, b) => a.uniqueName.localeCompare(b.uniqueName))
    .slice(0, BARO_HISTORY_MAX_ITEMS);

  const coverageStart =
    seed.coverageStart !== null && live.coverageStart !== null
      ? Math.min(seed.coverageStart, live.coverageStart)
      : (seed.coverageStart ?? live.coverageStart);

  return {
    version: 1,
    updatedAt: live.updatedAt,
    coverageStart,
    visits,
    lastSeen,
  };
}
