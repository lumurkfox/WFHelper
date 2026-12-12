import type { Fissure } from "../../types/world.js";
import { parseIsoDate } from "../format.js";
import { fissureTierClass } from "./relicConstants.js";

// Estimated cracking speed, fastest first. Unlisted missions follow the slow band.
const SPEED_BANDS = [
  ["capture", "exterminate", "sabotage", "rescue", "spy"],
  ["hijack", "assault", "disruption", "mobile defense"],
  ["excavation", "defense", "survival", "interception", "alchemy", "defection"],
];

function speedRank(missionType = "") {
  const label = missionType.toLowerCase();
  const rank = SPEED_BANDS.findIndex((band) => band.includes(label));
  return rank === -1 ? SPEED_BANDS.length : rank;
}

export function crackingFissuresForEra(
  fissures: readonly Fissure[] | undefined,
  era: string,
  nowMs: number,
): Fissure[] {
  const target = era.toLowerCase();
  const open = [];
  for (const fissure of fissures ?? []) {
    // The planner covers regular star-chart nodes, so omit Railjack Void Storms.
    if (fissure.isStorm || fissure.expired) continue;
    const tier = fissureTierClass(fissure.tier);
    if (tier === "omnia" ? target === "requiem" : tier !== target) continue;
    const expiry = parseIsoDate(fissure.expiry)?.getTime();
    if (expiry === undefined || expiry <= nowMs) continue;
    open.push({ fissure, expiry, rank: speedRank(fissure.missionType) });
  }
  return open.sort((a, b) => a.rank - b.rank || b.expiry - a.expiry).map((row) => row.fissure);
}
