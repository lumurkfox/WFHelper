import { describe, expect, it } from "vitest";

import {
  arbiAveragePool,
  arbiClientRunsLeftOut,
  arbiMetricValue,
  arbiUsableRuns,
  buildArbiComparison,
  formatArbiMetric,
  isIncompleteRun,
} from "../../../../src/lib/arbi/arbiCompare.js";
import type { ArbiRunRecord, ArbiRunStats } from "../../../../src/types/ipc.js";

function makeStats(overrides: Partial<ArbiRunStats> = {}): ArbiRunStats {
  return {
    killsPerDrone: 0,
    avgDroneIntervalSec: null,
    expectedVitusMean: 0,
    expectedVitusStd: 0,
    vitusPerMin: 0,
    wavesPerRotation: 3,
    droneTimestamps: [],
    rewardTimestamps: [],
    preciseStartSec: null,
    lastActivitySec: 0,
    saturationBuckets: [],
    waves: null,
    ...overrides,
  };
}

function makeRun(overrides: Partial<ArbiRunRecord> = {}): ArbiRunRecord {
  return {
    id: "2026-07-08_00-15-00",
    startedAt: 1_800_000_000_000,
    endedAt: 1_800_000_600_000,
    missionName: "Arbitration: Casta Defense (Ceres)",
    node: "Casta Defense (Ceres)",
    missionType: "defense",
    durationSec: 600,
    rotations: 4,
    drones: 20,
    totalEnemies: 400,
    vitusActual: null,
    logFile: null,
    logSizeBytes: 0,
    endReason: "mission-end",
    source: "live",
    stats: makeStats(),
    ...overrides,
  };
}

describe("arbiMetricValue", () => {
  it("derives per-minute rates from the record, without stats", () => {
    const run = makeRun({ stats: null });
    expect(arbiMetricValue(run, "dronesPerMin")).toBeCloseTo(2, 6);
    expect(arbiMetricValue(run, "enemiesPerMin")).toBeCloseTo(40, 6);
    expect(arbiMetricValue(run, "dronesPerRotation")).toBeCloseTo(5, 6);
    expect(arbiMetricValue(run, "killsPerDrone")).toBeCloseTo(20, 6);
  });

  it("returns null for stats-only metrics when a run has no stats", () => {
    const run = makeRun({ stats: null });
    expect(arbiMetricValue(run, "expectedVitus")).toBeNull();
    expect(arbiMetricValue(run, "avgDroneIntervalSec")).toBeNull();
    expect(arbiMetricValue(run, "saturationPct")).toBeNull();
    expect(arbiMetricValue(run, "expectedVitusPerMin")).toBeNull();
  });

  it("prefers the typed-in vitus over the model for vitus/min", () => {
    const modelled = makeRun({ stats: makeStats({ vitusPerMin: 3 }) });
    expect(arbiMetricValue(modelled, "vitusPerMin")).toBeCloseTo(3, 6);
    const actual = makeRun({ vitusActual: 60, stats: makeStats({ vitusPerMin: 3 }) });
    expect(arbiMetricValue(actual, "vitusPerMin")).toBeCloseTo(6, 6);
    // The expected rate stays the model even when the actual is known.
    expect(arbiMetricValue(actual, "expectedVitusPerMin")).toBeCloseTo(3, 6);
  });

  it("guards zero-length and zero-rotation runs", () => {
    const run = makeRun({ durationSec: 0, rotations: 0, drones: 0 });
    expect(arbiMetricValue(run, "dronesPerMin")).toBeNull();
    expect(arbiMetricValue(run, "dronesPerRotation")).toBeNull();
    expect(arbiMetricValue(run, "killsPerDrone")).toBeNull();
  });

  it("reads the saturation share from the run's own buckets", () => {
    const run = makeRun({
      stats: makeStats({
        saturationBuckets: [
          { minCount: 0, label: "0-2", seconds: 30, pct: 30 },
          { minCount: 15, label: "15-17", seconds: 70, pct: 70 },
        ],
      }),
    });
    expect(arbiMetricValue(run, "saturationPct")).toBeCloseTo(70, 6);
  });
});

describe("formatArbiMetric", () => {
  it("formats each unit and passes null through", () => {
    expect(formatArbiMetric(3725, "duration")).toBe("1h 2m 5s");
    expect(formatArbiMetric(1.234, "decimal2")).toBe("1.23");
    expect(formatArbiMetric(1.25, "seconds")).toBe("1.25s");
    expect(formatArbiMetric(12.34, "percent")).toBe("12.3%");
    expect(formatArbiMetric(null, "int")).toBeNull();
    expect(formatArbiMetric(Number.NaN, "int")).toBeNull();
  });
});

describe("arbiUsableRuns", () => {
  it("drops truncated logs and flagged duplicates", () => {
    const good = makeRun({ id: "a" });
    const truncated = makeRun({ id: "b", endReason: "log-truncated" });
    const duplicate = makeRun({ id: "c", duplicateOf: "a" });
    expect(isIncompleteRun(truncated)).toBe(true);
    expect(arbiUsableRuns([good, truncated, duplicate]).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("arbiAveragePool", () => {
  const reference = makeRun({ id: "ref", node: "Casta", missionType: "defense", players: ["a"] });
  const runs = [
    reference,
    makeRun({ id: "same-node", node: "Casta", missionType: "interception", players: ["a", "b"] }),
    makeRun({ id: "same-type", node: "Stofler", missionType: "defense", players: ["a", "b"] }),
    makeRun({ id: "same-squad", node: "Stofler", missionType: "interception", players: ["z"] }),
  ];

  it("keeps every usable run when the scope is the filtered list", () => {
    expect(arbiAveragePool(runs, reference, "filtered")).toHaveLength(4);
  });

  it("narrows by node, mission type and squad size", () => {
    expect(arbiAveragePool(runs, reference, "node").map((r) => r.id)).toEqual(["ref", "same-node"]);
    expect(arbiAveragePool(runs, reference, "missionType").map((r) => r.id)).toEqual([
      "ref",
      "same-type",
    ]);
    expect(arbiAveragePool(runs, reference, "squad").map((r) => r.id)).toEqual([
      "ref",
      "same-squad",
    ]);
  });

  it("falls back to every usable run without a reference", () => {
    expect(arbiAveragePool(runs, null, "node")).toHaveLength(4);
  });
});

describe("buildArbiComparison", () => {
  const fast = makeRun({ id: "fast", drones: 40, durationSec: 600 });
  const slow = makeRun({ id: "slow", drones: 10, durationSec: 600 });

  it("flags the best cell per row for both directions", () => {
    const rows = buildArbiComparison([fast, slow], []);
    const dpm = rows.find((row) => row.metric.key === "dronesPerMin");
    expect(dpm?.cells.map((c) => c.best)).toEqual([true, false]);
    // Fewer kills per drone is the better end of that row.
    const kpd = rows.find((row) => row.metric.key === "killsPerDrone");
    expect(kpd?.cells.map((c) => c.best)).toEqual([true, false]);
  });

  it("never ranks a client run's longer window against a host run", () => {
    // The client run is timed through load-in and extraction, so it reads longer.
    const client = makeRun({
      id: "client",
      clientSide: true,
      stats: null,
      durationSec: 1200,
      vitusActual: 400,
    });
    const host = makeRun({ id: "host", durationSec: 600, vitusActual: 300 });
    const rows = buildArbiComparison([client, host], []);
    const duration = rows.find((row) => row.metric.key === "durationSec");
    expect(duration?.cells.map((c) => c.best)).toEqual([false, false]);
    const vpm = rows.find((row) => row.metric.key === "vitusPerMin");
    expect(vpm?.cells.map((c) => c.best)).toEqual([false, false]);
    // Vitus itself is a total, so it still compares.
    const vitus = rows.find((row) => row.metric.key === "vitusActual");
    expect(vitus?.cells.map((c) => c.best)).toEqual([true, false]);
  });

  it("highlights nothing when a single run is compared", () => {
    const rows = buildArbiComparison([fast], []);
    expect(rows.every((row) => row.cells.every((cell) => !cell.best))).toBe(true);
  });

  it("shares the highlight on a tie", () => {
    const rows = buildArbiComparison([fast, makeRun({ id: "twin", drones: 40 })], []);
    const drones = rows.find((row) => row.metric.key === "drones");
    expect(drones?.cells.map((c) => c.best)).toEqual([true, true]);
  });

  it("averages only the runs that have the metric", () => {
    const rows = buildArbiComparison([fast], [fast, slow, makeRun({ id: "n", stats: null })]);
    const expected = rows.find((row) => row.metric.key === "expectedVitus");
    // The stats-less run contributes nothing rather than a zero.
    expect(expected?.average).toBe(0);
    const dpm = rows.find((row) => row.metric.key === "dronesPerMin");
    expect(dpm?.average).toBeCloseTo((4 + 1 + 2) / 3, 6);
  });

  it("emits null cells for a run without stats", () => {
    const rows = buildArbiComparison([makeRun({ id: "other", stats: null })], []);
    const saturation = rows.find((row) => row.metric.key === "saturationPct");
    expect(saturation?.cells[0].value).toBeNull();
  });
});

describe("client runs", () => {
  // A joined player's record stores zeros where the host's enemy-spawn lines would have gone.
  const client = (overrides: Partial<ArbiRunRecord> = {}): ArbiRunRecord =>
    makeRun({
      id: "client",
      clientSide: true,
      drones: 0,
      totalEnemies: 0,
      stats: null,
      ...overrides,
    });

  it("reports every host-only metric as unavailable instead of zero", () => {
    const run = client();
    for (const key of [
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
    ] as const) {
      expect(arbiMetricValue(run, key), key).toBeNull();
    }
    // What the log did measure stays.
    expect(arbiMetricValue(run, "durationSec")).toBe(600);
    expect(arbiMetricValue(run, "rotations")).toBe(4);
  });

  it("keeps a typed-in vitus total usable, but never a modelled rate", () => {
    expect(arbiMetricValue(client({ vitusActual: 60 }), "vitusPerMin")).toBeCloseTo(6, 6);
    expect(arbiMetricValue(client(), "vitusPerMin")).toBeNull();
  });

  it("stays out of every average and personal-best pool", () => {
    const host = makeRun({ id: "host" });
    expect(arbiUsableRuns([host, client()]).map((r) => r.id)).toEqual(["host"]);
    expect(arbiAveragePool([host, client()], host, "filtered").map((r) => r.id)).toEqual(["host"]);
    expect(arbiAveragePool([host, client()], host, "node").map((r) => r.id)).toEqual(["host"]);
  });

  it("does not drag the drones-per-minute average down", () => {
    const hosts = [makeRun({ id: "a", drones: 20 }), makeRun({ id: "b", drones: 40 })];
    const withClient = buildArbiComparison(
      hosts,
      arbiAveragePool([...hosts, client()], null, "filtered"),
    );
    const without = buildArbiComparison(hosts, arbiAveragePool(hosts, null, "filtered"));
    const dronesRow = (rows: typeof without) => rows.find((r) => r.metric.key === "dronesPerMin");
    expect(dronesRow(withClient)?.average).toBeCloseTo(3, 6);
    expect(dronesRow(withClient)?.average).toBe(dronesRow(without)?.average);
  });

  it("leaves a client column empty and never marks it best", () => {
    const host = makeRun({ id: "host" });
    const rows = buildArbiComparison([host, client()], arbiAveragePool([host], host, "filtered"));
    const drones = rows.find((r) => r.metric.key === "drones");
    expect(drones?.cells.map((c) => c.value)).toEqual([20, null]);
    expect(drones?.cells.map((c) => c.best)).toEqual([false, false]);
  });

  it("counts the client runs an average had to leave out, within its scope", () => {
    const reference = makeRun({ id: "ref", node: "Casta", missionType: "defense" });
    const runs = [
      reference,
      client({ id: "c1", node: "Casta" }),
      client({ id: "c2", node: "Elsewhere" }),
    ];
    expect(arbiClientRunsLeftOut(runs, reference, "filtered")).toBe(2);
    expect(arbiClientRunsLeftOut(runs, reference, "node")).toBe(1);
    expect(arbiClientRunsLeftOut([reference], reference, "node")).toBe(0);
  });

  it("does not count a duplicate or truncated client run as left out", () => {
    const reference = makeRun({ id: "ref" });
    const runs = [
      reference,
      client({ id: "kept" }),
      client({ id: "copy", duplicateOf: "kept" }),
      client({ id: "cut", endReason: "log-truncated" }),
    ];
    expect(arbiClientRunsLeftOut(runs, reference, "filtered")).toBe(1);
  });
});
