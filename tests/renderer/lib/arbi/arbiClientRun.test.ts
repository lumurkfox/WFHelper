import { describe, expect, it } from "vitest";

import {
  arbiDetailSections,
  arbiHostCount,
  arbiKpiKeys,
  isClientRun,
} from "../../../../src/lib/arbi/arbiClientRun.js";
import type { ArbiRunRecord, ArbiRunStats } from "../../../../src/types/ipc.js";
import de from "../../../../src/i18n/de.json";
import en from "../../../../src/i18n/en.json";
import ko from "../../../../src/i18n/ko.json";
import zh from "../../../../src/i18n/zh.json";

const STATS: ArbiRunStats = {
  killsPerDrone: 5,
  avgDroneIntervalSec: 30,
  expectedVitusMean: 10,
  expectedVitusStd: 2,
  vitusPerMin: 1,
  wavesPerRotation: 3,
  droneTimestamps: [],
  rewardTimestamps: [],
  preciseStartSec: null,
  lastActivitySec: 0,
  saturationBuckets: [],
  waves: null,
};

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
    drones: 1234,
    totalEnemies: 400,
    vitusActual: null,
    logFile: null,
    logSizeBytes: 0,
    endReason: "mission-end",
    source: "live",
    stats: STATS,
    ...overrides,
  };
}

const clientRun = (): ArbiRunRecord =>
  makeRun({ clientSide: true, drones: 0, totalEnemies: 0, stats: null });

describe("isClientRun", () => {
  it("reads a record without the marker as a host run", () => {
    expect(isClientRun(makeRun())).toBe(false);
    expect(isClientRun(makeRun({ clientSide: false }))).toBe(false);
    expect(isClientRun(clientRun())).toBe(true);
  });
});

describe("arbiHostCount", () => {
  it("shows a dash, not a zero, for a client run", () => {
    expect(arbiHostCount(clientRun(), 0)).toBe("–");
  });

  it("formats the count of a host run, zero included", () => {
    expect(arbiHostCount(makeRun(), 1234)).toBe((1234).toLocaleString());
    expect(arbiHostCount(makeRun({ drones: 0 }), 0)).toBe("0");
  });
});

describe("arbiKpiKeys", () => {
  it("gives a client run only the duration tile", () => {
    expect(arbiKpiKeys(clientRun())).toEqual(["duration"]);
  });

  it("adds the entered Vitus and its rate to a client run once it is set", () => {
    const run = { ...clientRun(), vitusActual: 480 };
    expect(arbiKpiKeys(run)).toEqual(["duration", "vitus", "vpm"]);
    // No duration, no rate to show.
    expect(arbiKpiKeys({ ...run, durationSec: 0 })).toEqual(["duration", "vitus"]);
  });

  it("keeps the full strip for a host run, and the short one without stats", () => {
    expect(arbiKpiKeys(makeRun())).toEqual([
      "drones",
      "enemies",
      "kpd",
      "duration",
      "interval",
      "vpm",
    ]);
    expect(arbiKpiKeys(makeRun({ stats: null }))).toEqual(["drones", "enemies", "duration"]);
  });

  it("adds the entered Vitus and its rate to a host run without stats", () => {
    expect(arbiKpiKeys(makeRun({ stats: null, vitusActual: 300 }))).toEqual([
      "drones",
      "enemies",
      "duration",
      "vitus",
      "vpm",
    ]);
  });
});

describe("arbiDetailSections", () => {
  it("hides the charts and the log-count note and explains why for a client run", () => {
    // Even a record that somehow kept stats must not show a client run's zero charts.
    expect(arbiDetailSections({ ...clientRun(), stats: STATS })).toEqual({
      charts: false,
      confidence: false,
      clientNotice: true,
      vitusEntry: true,
    });
  });

  it("lets a client run record its Vitus although it has no stats", () => {
    const run = clientRun();
    expect(run.stats).toBeNull();
    expect(arbiDetailSections(run).vitusEntry).toBe(true);
  });

  it("lets a host Survival or Excavation run, which has no stats, record its Vitus too", () => {
    expect(arbiDetailSections(makeRun({ stats: null })).vitusEntry).toBe(true);
  });

  it("shows everything for a host run with stats and no client note", () => {
    expect(arbiDetailSections(makeRun())).toEqual({
      charts: true,
      confidence: true,
      clientNotice: false,
      vitusEntry: true,
    });
    expect(arbiDetailSections(makeRun({ stats: null }))).toEqual({
      charts: false,
      confidence: true,
      clientNotice: false,
      vitusEntry: true,
    });
  });
});

describe("client run wording", () => {
  const CATALOGUES = { en, de, ko, zh } as Record<string, Record<string, string>>;
  const KEYS = [
    "arbi.client.badge",
    "arbi.client.explain",
    "arbi.col.vitus",
    "arbi.vitus.clientTitle",
    "arbi.vitus.clientDesc",
    "arbi.compare.clientExcluded",
    "arbi.skipped.title",
    "arbi.skipped.message",
  ];

  it.each(Object.keys(CATALOGUES))("has every client-run string in %s", (code) => {
    for (const key of KEYS) expect(CATALOGUES[code][key], `${code} ${key}`).toBeTruthy();
  });

  it("says why the stats are missing in plain words", () => {
    expect(en["arbi.client.explain"]).toBe(
      "Joined as a client: the host's game logs enemy data, so these stats aren't available.",
    );
  });

  it("no longer tells the player client runs are skipped on import", () => {
    expect(en["arbi.importResult"]).not.toMatch(/client/i);
  });
});
