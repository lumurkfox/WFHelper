import type { ArbiRunRecord } from "../config/shared/arbiTypes";
import type { MissionRewardSummary } from "../config/shared/missionRewardsTypes";
import { applyMeasuredVitus, setMeasuredVitusLookup } from "./arbiRunTracker";
import { onHistoryChanged, summariesEndedBetween } from "./missionRewardsHistory";

/** Vitus Essence's inventory name. */
export const VITUS_ITEM = "/Lotus/Types/Items/MiscItems/Elitium";

/** A run's end is game time laid over the wall clock it started at, and the reward
 * read anchors to the inventory sync: the two agree within seconds, rarely minutes. */
const END_SLACK_MS = 5 * 60_000;

/** A read's baseline inventory is the one synced before its mission. The run's own
 * read has one from well before its end; a baseline at or after the end belongs to a
 * later mission, so the run's own read produced nothing. */
const BASELINE_BEFORE_END_MARGIN_MS = 60_000;

type RunKey = Pick<ArbiRunRecord, "startedAt" | "endedAt" | "solNode" | "missionTypeRaw">;

/** The rewards read for this run's mission: same node, ended while the run did, and
 * one mission alone, since a batch carried over from failed reads mixes missions. */
export function matchRunSummary(
  run: RunKey,
  summaries: readonly MissionRewardSummary[],
): MissionRewardSummary | null {
  if (!run.solNode) return null;
  let best: MissionRewardSummary | null = null;
  for (const summary of summaries) {
    if (summary.missionCount !== 1 || summary.node !== run.solNode) continue;
    if (summary.missionType && run.missionTypeRaw && summary.missionType !== run.missionTypeRaw) {
      continue;
    }
    if (summary.endedAt < run.startedAt || summary.endedAt > run.endedAt + END_SLACK_MS) continue;
    if (
      summary.baselineAt !== undefined &&
      summary.baselineAt >= run.endedAt - BASELINE_BEFORE_END_MARGIN_MS
    ) {
      continue;
    }
    if (!best || Math.abs(summary.endedAt - run.endedAt) < Math.abs(best.endedAt - run.endedAt)) {
      best = summary;
    }
  }
  return best;
}

export function vitusInSummary(summary: MissionRewardSummary): number {
  return summary.items
    .filter((item) => item.uniqueName === VITUS_ITEM)
    .reduce((sum, item) => sum + item.count, 0);
}

function measuredVitusFor(run: RunKey): number | null {
  const summary = matchRunSummary(
    run,
    summariesEndedBetween(run.startedAt, run.endedAt + END_SLACK_MS),
  );
  return summary ? vitusInSummary(summary) : null;
}

let unsubscribe: (() => void) | null = null;

/** Runs get the Vitus their mission's reward read measured: a new run when it is
 * built, older ones whenever the history loads or records a mission. */
export function initArbiVitusLink(onRunUpdated: (run: ArbiRunRecord) => void): void {
  setMeasuredVitusLookup(measuredVitusFor);
  unsubscribe?.();
  unsubscribe = onHistoryChanged(() => {
    for (const run of applyMeasuredVitus()) onRunUpdated(run);
  });
  for (const run of applyMeasuredVitus()) onRunUpdated(run);
}

export function stopArbiVitusLink(): void {
  unsubscribe?.();
  unsubscribe = null;
  setMeasuredVitusLookup(null);
}
