import type { MessageKey } from "../i18n.js";
import type { ArbiRunRecord } from "../../types/ipc.js";
import { isClientRun } from "../../../config/shared/arbiTypes.js";
import {
  ARBI_SATURATION_THRESHOLD,
  formatDuration,
  saturationAboveThresholdPct,
} from "./arbiChartData.js";

/** Columns the comparison table can hold before the rows get unreadable. */
export const ARBI_COMPARE_MAX = 4;

type ArbiMetricKey =
  | "durationSec"
  | "rotations"
  | "drones"
  | "totalEnemies"
  | "killsPerDrone"
  | "avgDroneIntervalSec"
  | "dronesPerMin"
  | "enemiesPerMin"
  | "expectedVitus"
  | "vitusActual"
  | "vitusPerMin"
  | "expectedVitusPerMin"
  | "saturationPct"
  | "dronesPerRotation";

type ArbiMetricFormat = "int" | "duration" | "decimal1" | "decimal2" | "seconds" | "percent";

interface ArbiMetricDef {
  key: ArbiMetricKey;
  labelKey: MessageKey;
  /** Which end of the row wins the highlight. */
  better: "high" | "low";
  format: ArbiMetricFormat;
}

const ARBI_COMPARE_METRICS: readonly ArbiMetricDef[] = [
  { key: "durationSec", labelKey: "common.duration", better: "high", format: "duration" },
  { key: "rotations", labelKey: "arbi.col.rotations", better: "high", format: "int" },
  { key: "drones", labelKey: "arbi.kpi.drones", better: "high", format: "int" },
  { key: "totalEnemies", labelKey: "arbi.kpi.totalEnemies", better: "high", format: "int" },
  { key: "killsPerDrone", labelKey: "arbi.kpi.killsPerDrone", better: "low", format: "decimal2" },
  {
    key: "avgDroneIntervalSec",
    labelKey: "arbi.kpi.avgInterval",
    better: "low",
    format: "seconds",
  },
  { key: "dronesPerMin", labelKey: "arbi.metric.dronesPerMin", better: "high", format: "decimal2" },
  {
    key: "enemiesPerMin",
    labelKey: "arbi.metric.enemiesPerMin",
    better: "high",
    format: "decimal1",
  },
  {
    key: "dronesPerRotation",
    labelKey: "arbi.metric.dronesPerRotation",
    better: "high",
    format: "decimal1",
  },
  { key: "expectedVitus", labelKey: "arbi.metric.expectedVitus", better: "high", format: "int" },
  { key: "vitusActual", labelKey: "arbi.col.vitus", better: "high", format: "int" },
  { key: "vitusPerMin", labelKey: "arbi.kpi.vitusPerMin", better: "high", format: "decimal2" },
  { key: "saturationPct", labelKey: "arbi.metric.saturation", better: "high", format: "percent" },
];

/** A truncated log under-reports every count, so it stays out of averages and PB pools. */
export function isIncompleteRun(run: ArbiRunRecord): boolean {
  return run.endReason === "log-truncated";
}

/** Metrics built from the host's enemy-spawn lines; a joined player's log has none, so a
 * stored 0 there is "not measured", never a real count. */
const HOST_ONLY_METRICS: ReadonlySet<ArbiMetricKey> = new Set([
  "drones",
  "totalEnemies",
  "killsPerDrone",
  "avgDroneIntervalSec",
  "dronesPerMin",
  "enemiesPerMin",
  "dronesPerRotation",
  "expectedVitus",
  "expectedVitusPerMin",
  "saturationPct",
]);

export function arbiMetricValue(run: ArbiRunRecord, key: ArbiMetricKey): number | null {
  if (isClientRun(run) && HOST_ONLY_METRICS.has(key)) return null;
  const minutes = run.durationSec > 0 ? run.durationSec / 60 : 0;
  switch (key) {
    case "durationSec":
      return run.durationSec;
    case "rotations":
      return run.rotations;
    case "drones":
      return run.drones;
    case "totalEnemies":
      return run.totalEnemies;
    case "killsPerDrone":
      return run.drones > 0 ? run.totalEnemies / run.drones : null;
    case "avgDroneIntervalSec":
      return run.stats?.avgDroneIntervalSec ?? null;
    case "dronesPerMin":
      return minutes > 0 ? run.drones / minutes : null;
    case "enemiesPerMin":
      return minutes > 0 ? run.totalEnemies / minutes : null;
    case "dronesPerRotation":
      return run.rotations > 0 ? run.drones / run.rotations : null;
    case "expectedVitus":
      return run.stats ? run.stats.expectedVitusMean : null;
    case "vitusActual":
      return run.vitusActual;
    case "expectedVitusPerMin":
      return run.stats ? run.stats.vitusPerMin : null;
    // Falls back to the model so a run with no typed-in vitus still has a row.
    case "vitusPerMin":
      if (run.vitusActual !== null && minutes > 0) return run.vitusActual / minutes;
      return run.stats ? run.stats.vitusPerMin : null;
    case "saturationPct":
      return run.stats
        ? saturationAboveThresholdPct(run.stats.saturationBuckets, ARBI_SATURATION_THRESHOLD)
        : null;
  }
}

export function formatArbiMetric(value: number | null, format: ArbiMetricFormat): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (format === "duration") return formatDuration(value);
  if (format === "int") return Math.round(value).toLocaleString();
  if (format === "decimal1") return value.toFixed(1);
  if (format === "decimal2") return value.toFixed(2);
  if (format === "seconds") return `${value.toFixed(2)}s`;
  return `${value.toFixed(1)}%`;
}

export type ArbiAverageScope = "filtered" | "missionType" | "node" | "squad";

/** Runs that may feed an average or a personal-best pool. A client run is left out
 * entirely: its drone and enemy fields were never measured, so averaging it in
 * would pull every host-side figure down. */
export function arbiUsableRuns(runs: readonly ArbiRunRecord[]): ArbiRunRecord[] {
  return runs.filter(
    (run) => !isIncompleteRun(run) && !isClientRun(run) && run.duplicateOf === undefined,
  );
}

function inScope(
  runs: readonly ArbiRunRecord[],
  reference: ArbiRunRecord | null,
  scope: ArbiAverageScope,
): ArbiRunRecord[] {
  if (!reference || scope === "filtered") return [...runs];
  if (scope === "missionType")
    return runs.filter((run) => run.missionType === reference.missionType);
  if (scope === "node") return runs.filter((run) => run.node === reference.node);
  const squad = reference.players?.length ?? 0;
  return runs.filter((run) => (run.players?.length ?? 0) === squad);
}

export function arbiAveragePool(
  runs: readonly ArbiRunRecord[],
  reference: ArbiRunRecord | null,
  scope: ArbiAverageScope,
): ArbiRunRecord[] {
  return arbiUsableRuns(inScope(runs, reference, scope));
}

/** Client runs the same average had to leave out, so the pool size can be explained. */
export function arbiClientRunsLeftOut(
  runs: readonly ArbiRunRecord[],
  reference: ArbiRunRecord | null,
  scope: ArbiAverageScope,
): number {
  // A duplicate or truncated client run is already out of every pool for its own reason.
  return inScope(runs, reference, scope).filter(
    (run) => isClientRun(run) && !isIncompleteRun(run) && run.duplicateOf === undefined,
  ).length;
}

interface ArbiCompareCell {
  value: number | null;
  best: boolean;
}

interface ArbiCompareRow {
  metric: ArbiMetricDef;
  cells: ArbiCompareCell[];
  average: number | null;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** A client run is timed from mission start to extraction, a host run from its first
 * wave to its last activity, so these two never rank a client run against a host one. */
const WINDOW_METRICS: ReadonlySet<ArbiMetricKey> = new Set(["durationSec", "vitusPerMin"]);

/** One row per metric, cells in `runs` order, best value flagged (ties share it). */
export function buildArbiComparison(
  runs: readonly ArbiRunRecord[],
  averagePool: readonly ArbiRunRecord[],
): ArbiCompareRow[] {
  return ARBI_COMPARE_METRICS.map((metric) => {
    const values = runs.map((run) => arbiMetricValue(run, metric.key));
    const mixed = runs.some(isClientRun) && runs.some((run) => !isClientRun(run));
    // With mixed columns a window metric ranks only the host runs.
    const ranks = (index: number): boolean =>
      !(mixed && WINDOW_METRICS.has(metric.key) && isClientRun(runs[index]));
    const present = values.filter(
      (v, index): v is number => v !== null && Number.isFinite(v) && ranks(index),
    );
    const bestValue =
      present.length > 0
        ? metric.better === "high"
          ? Math.max(...present)
          : Math.min(...present)
        : null;
    const poolValues = averagePool
      .map((run) => arbiMetricValue(run, metric.key))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    return {
      metric,
      cells: values.map((value, index) => ({
        value,
        // A single column has no comparison to win.
        best: bestValue !== null && present.length > 1 && ranks(index) && value === bestValue,
      })),
      average: mean(poolValues),
    };
  });
}
