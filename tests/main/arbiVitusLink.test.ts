import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ArbiRunRecord } from "../../config/shared/arbiTypes";
import type { MissionRewardSummary } from "../../config/shared/missionRewardsTypes";

let tmpDir: string;

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name !== "userData") throw new Error(`unexpected getPath(${name})`);
      return tmpDir;
    },
  },
}));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import * as tracker from "../../services/arbiRunTracker";
import * as history from "../../services/missionRewardsHistory";
import {
  VITUS_ITEM,
  initArbiVitusLink,
  matchRunSummary,
  stopArbiVitusLink,
  vitusInSummary,
} from "../../services/arbiVitusLink";

const ALLOY = "/Lotus/Types/Items/MiscItems/AlloyPlate";
const T0 = Date.UTC(2026, 11, 12, 6, 30, 0);
const MIN = 60_000;

const CLIENT_FIXTURE = path.join(
  __dirname,
  "..",
  "fixtures",
  "arbi",
  "sedna-client-disruption-ee.log",
);

function summary(endedAt: number, extra: Partial<MissionRewardSummary> = {}): MissionRewardSummary {
  return {
    id: `${endedAt}-${endedAt + 9_000}`,
    endedAt,
    readAt: endedAt + 9_000,
    missionCount: 1,
    missionType: "MT_ARTIFACT",
    node: "SolNode177",
    items: [
      { uniqueName: ALLOY, count: 1824 },
      { uniqueName: VITUS_ITEM, count: 14 },
    ],
    credits: 177_469,
    endo: 3_070,
    ...extra,
  };
}

const run = {
  startedAt: T0,
  endedAt: T0 + 20 * MIN,
  solNode: "SolNode177",
  missionTypeRaw: "MT_ARTIFACT",
};

/** Saves the real client fixture as a live run. */
function recordClientRun(): Promise<ArbiRunRecord> {
  const saved = new Promise<ArbiRunRecord>((resolve) => {
    tracker.setArbiCallbacks({ onRunSaved: resolve });
  });
  for (const line of fs.readFileSync(CLIENT_FIXTURE, "utf-8").split(/\r?\n/)) {
    if (line) tracker.processArbiLine(line, "file");
  }
  return saved;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arbi-vitus-link-"));
});

afterEach(() => {
  stopArbiVitusLink();
  tracker.__resetArbiTrackerForTest();
  history.unloadHistory();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("matchRunSummary", () => {
  it("takes the single mission on the run's node that ended with it", () => {
    const match = summary(run.endedAt + 4_000);
    expect(matchRunSummary(run, [match])).toBe(match);
    expect(vitusInSummary(match)).toBe(14);
  });

  it("prefers the mission ending closest to the run", () => {
    const early = summary(run.startedAt + 2 * MIN);
    const close = summary(run.endedAt - 1_000);
    expect(matchRunSummary(run, [early, close])).toBe(close);
  });

  it("skips another node, another mission type, a batch and anything outside the run", () => {
    expect(matchRunSummary(run, [summary(run.endedAt, { node: "SolNode129" })])).toBeNull();
    expect(matchRunSummary(run, [summary(run.endedAt, { missionType: "MT_DEFENSE" })])).toBeNull();
    expect(matchRunSummary(run, [summary(run.endedAt, { missionCount: 2 })])).toBeNull();
    expect(matchRunSummary(run, [summary(run.startedAt - 1_000)])).toBeNull();
    expect(matchRunSummary(run, [summary(run.endedAt + 6 * MIN)])).toBeNull();
  });

  it("reads the summary whose baseline predates the run's end, or has none", () => {
    const early = summary(run.endedAt + 4_000, { baselineAt: run.startedAt - 10 * MIN });
    expect(matchRunSummary(run, [early])).toBe(early);
    const unknown = summary(run.endedAt + 4_000);
    expect(unknown.baselineAt).toBeUndefined();
    expect(matchRunSummary(run, [unknown])).toBe(unknown);
  });

  it("skips a later mission whose baseline was synced once the run had ended", () => {
    const later = summary(run.endedAt + 3 * MIN, { baselineAt: run.endedAt + 20_000 });
    expect(matchRunSummary(run, [later])).toBeNull();
    const justBefore = summary(run.endedAt + 3 * MIN, { baselineAt: run.endedAt - 61_000 });
    expect(matchRunSummary(run, [justBefore])).toBe(justBefore);
  });

  it("needs the run's node to match anything", () => {
    expect(matchRunSummary({ ...run, solNode: null }, [summary(run.endedAt)])).toBeNull();
  });

  it("reads a mission without Vitus as zero earned", () => {
    expect(vitusInSummary(summary(run.endedAt, { items: [{ uniqueName: ALLOY, count: 5 }] }))).toBe(
      0,
    );
  });
});

describe("initArbiVitusLink", () => {
  it("fills a saved run once its mission's rewards are recorded, and says so", async () => {
    history.loadHistory();
    tracker.initArbiTracker();
    const updated: ArbiRunRecord[] = [];
    initArbiVitusLink((r) => updated.push(r));

    const saved = await recordClientRun();
    expect(saved.vitusActual).toBeNull();

    history.appendSummary(summary(saved.endedAt + 3_000));

    expect(updated.map((r) => r.id)).toEqual([saved.id]);
    const stored = tracker.getRuns().find((r) => r.id === saved.id);
    expect(stored?.vitusActual).toBe(14);
    expect(stored?.vitusSource).toBe("measured");
    const index = JSON.parse(fs.readFileSync(path.join(tmpDir, "arbi-runs.json"), "utf-8"));
    expect(index.runs[0].vitusActual).toBe(14);
    expect(index.runs[0].vitusSource).toBe("measured");
  });

  it("fills a run as it is built when the rewards are already recorded", async () => {
    history.loadHistory();
    tracker.initArbiTracker();
    initArbiVitusLink(() => {});
    // The fixture's run lasts about 19.5 minutes from capture start.
    history.appendSummary(summary(Date.now() + 19.5 * MIN));

    const saved = await recordClientRun();
    expect(saved.vitusActual).toBe(14);
    expect(saved.vitusSource).toBe("measured");
  });

  it("leaves a typed figure alone and drops the measured mark when the player types", async () => {
    history.loadHistory();
    tracker.initArbiTracker();
    initArbiVitusLink(() => {});
    const saved = await recordClientRun();

    tracker.setRunVitus(saved.id, 40);
    history.appendSummary(summary(saved.endedAt + 3_000));
    const stored = tracker.getRuns().find((r) => r.id === saved.id);
    expect(stored?.vitusActual).toBe(40);
    expect(stored?.vitusSource).toBe("player");
  });

  it("keeps Vitus unknown when only a later same-node mission was read", async () => {
    history.loadHistory();
    tracker.initArbiTracker();
    initArbiVitusLink(() => {});
    const saved = await recordClientRun();

    // The run's own read only set a baseline, so the next mission's baseline is after the run.
    history.appendSummary(
      summary(saved.endedAt + 3 * MIN, {
        baselineAt: saved.endedAt + 20_000,
        items: [{ uniqueName: ALLOY, count: 9 }],
      }),
    );

    const stored = tracker.getRuns().find((r) => r.id === saved.id);
    expect(stored?.vitusActual).toBeNull();
    expect(stored?.vitusSource).toBeUndefined();
  });

  it("does not refill a measured figure the player cleared", async () => {
    history.loadHistory();
    tracker.initArbiTracker();
    initArbiVitusLink(() => {});
    const saved = await recordClientRun();
    history.appendSummary(summary(saved.endedAt + 3_000));
    expect(tracker.getRuns().find((r) => r.id === saved.id)?.vitusActual).toBe(14);

    tracker.setRunVitus(saved.id, null);
    history.appendSummary(summary(saved.endedAt + 4_000, { id: "other" }));
    const stored = tracker.getRuns().find((r) => r.id === saved.id);
    expect(stored?.vitusActual).toBeNull();
    expect(stored?.vitusSource).toBe("player");

    stopArbiVitusLink();
    tracker.__resetArbiTrackerForTest();
    tracker.initArbiTracker();
    initArbiVitusLink(() => {});
    expect(tracker.getRuns().find((r) => r.id === saved.id)?.vitusActual).toBeNull();
  });

  it("fills older runs from the history when it loads", async () => {
    tracker.initArbiTracker();
    const saved = await recordClientRun();
    expect(saved.vitusActual).toBeNull();

    history.loadHistory();
    history.appendSummary(summary(saved.endedAt + 3_000));
    history.unloadHistory();

    const updated: ArbiRunRecord[] = [];
    initArbiVitusLink((r) => updated.push(r));
    expect(updated).toHaveLength(0);
    history.loadHistory();

    expect(updated.map((r) => r.vitusActual)).toEqual([14]);
  });
});
