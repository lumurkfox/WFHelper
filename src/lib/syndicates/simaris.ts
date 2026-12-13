import { toFiniteNumber } from "../../../config/shared/numeric.js";
import type { RawInventoryData } from "../../types/inventory.js";
import { WEEK_MS } from "../format.js";
import { affiliationOf } from "./rankup.js";

// The Warframe Wiki's Cephalon Simaris page lists no ranks and a total ceiling of 125,000.
const SIMARIS_STANDING_CAP = 125_000;

interface SimarisTarget {
  enemyTypes: string[];
  enemyName: string | null;
  iconPath: string | null;
  scans: number | null;
  scansRequired: number;
  accepted: boolean;
  rewardStanding: number | null;
  rewardStoreItem: string | null;
  rewardQuantity: number | null;
}

// The enemy modal loads findEnemyByType lazily. Dailies only needs scan counts.
type EnemyLookup = (type: string) => { name: string } | null;

function enemyName(types: string[], lookup?: EnemyLookup): string | null {
  if (!lookup) return null;
  for (const type of types) {
    // The inventory can name the avatar where the Codex indexes its base type.
    const enemy = lookup(type) ?? (type.endsWith("Avatar") ? lookup(type.slice(0, -6)) : null);
    if (enemy?.name && !enemy.name.startsWith("/")) return enemy.name;
  }
  return null;
}

function readTarget(value: unknown, accepted: boolean, lookup?: EnemyLookup): SimarisTarget | null {
  if (!value || typeof value !== "object") return null;
  const info = value as Record<string, unknown>;
  const scansRequired = toFiniteNumber(info.ScansRequired);
  const scans = accepted ? toFiniteNumber(info.Scans) : null;
  if (scansRequired === null || scansRequired <= 0) return null;
  if (accepted && (scans === null || scans < 0)) return null;
  const enemyTypes = Array.isArray(info.EnemyTypes)
    ? info.EnemyTypes.filter((type): type is string => typeof type === "string")
    : [];
  return {
    enemyTypes,
    enemyName: enemyName(enemyTypes, lookup),
    iconPath: typeof info.EnemyIcon === "string" ? info.EnemyIcon : null,
    scans,
    scansRequired,
    accepted,
    rewardStanding: toFiniteNumber(info.RewardStanding),
    rewardStoreItem: typeof info.RewardStoreItem === "string" ? info.RewardStoreItem : null,
    rewardQuantity: toFiniteNumber(info.RewardQuantity),
  };
}

export function simarisStatus(inv: RawInventoryData | null, lookup?: EnemyLookup) {
  const entry = affiliationOf(inv, "LibrarySyndicate");
  const standing = toFiniteNumber(entry?.Standing) ?? 0;
  return {
    joined: entry !== null,
    standing,
    cap: SIMARIS_STANDING_CAP,
    capReached: standing >= SIMARIS_STANDING_CAP,
    dailyRemaining: toFiniteNumber(inv?.DailyAffiliationLibrary),
    target:
      readTarget(inv?.LibraryActiveDailyTaskInfo, true, lookup) ??
      readTarget(inv?.LibraryAvailableDailyTaskInfo, false, lookup),
  };
}

// Kahl's WeekCount starts on Monday 2014-02-10 at 00:00 UTC.
const KAHL_EPOCH_MS = Date.UTC(2014, 1, 10);

export function kahlStatus(inv: RawInventoryData | null, nowMs?: number) {
  const entry = affiliationOf(inv, "KahlSyndicate");
  const missions = entry?.WeeklyMissions;
  const currentWeek = nowMs === undefined ? null : Math.floor((nowMs - KAHL_EPOCH_MS) / WEEK_MS);
  const weeklyDone =
    currentWeek !== null &&
    Array.isArray(missions) &&
    missions.some((mission) => {
      if (!mission || typeof mission !== "object") return false;
      const record = mission as { WeekCount?: unknown; CompletedMission?: unknown };
      return record.WeekCount === currentWeek && record.CompletedMission === true;
    });
  return { started: entry !== null, rank: toFiniteNumber(entry?.Title), weeklyDone };
}
