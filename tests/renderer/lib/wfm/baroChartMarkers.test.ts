import { describe, expect, it } from "vitest";

import type { BaroHistory } from "../../../../config/shared/baroHistory.js";
import {
  collectBaroVisitTimes,
  hasBaroVisitInBucket,
  projectBaroVisits,
  resolveUniqueNameForSlug,
} from "../../../../src/lib/wfm/baroChartMarkers.js";
import type { WfmItemsLookup } from "../../../../src/types/ipc.js";
import type { VaultTrader } from "../../../../src/types/world.js";

const PRIMED_FLOW_STORE = "/Lotus/StoreItems/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert";
const PRIMED_FLOW_CANONICAL = "/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert";
const OTHER_ITEM = "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponCritChanceModExpert";

describe("resolveUniqueNameForSlug", () => {
  const wfmItems: WfmItemsLookup = {
    "primed flow": { url_name: "primed_flow", gameRef: PRIMED_FLOW_STORE },
    invalid: { url_name: "invalid_item", gameRef: "NotLotus/Path" },
  };

  it("resolves a slug and canonicalizes StoreItems paths", () => {
    expect(resolveUniqueNameForSlug("primed_flow", wfmItems)).toBe(PRIMED_FLOW_CANONICAL);
  });

  it("returns null for missing slugs or non-/Lotus/ refs", () => {
    expect(resolveUniqueNameForSlug(null, wfmItems)).toBeNull();
    expect(resolveUniqueNameForSlug("missing_item", wfmItems)).toBeNull();
    expect(resolveUniqueNameForSlug("invalid_item", wfmItems)).toBeNull();
  });
});

describe("collectBaroVisitTimes", () => {
  const t1 = Date.UTC(2026, 9, 2, 13, 0, 0);
  const t2 = Date.UTC(2026, 9, 16, 13, 0, 0);
  const t3 = Date.UTC(2026, 9, 30, 13, 0, 0);
  const future = Date.UTC(2026, 11, 25, 13, 0, 0);

  const history: BaroHistory = {
    version: 1,
    updatedAt: t3,
    coverageStart: t1,
    visits: [
      {
        id: `d${t2}`,
        activation: t2,
        expiry: t2 + 48 * 3_600_000,
        node: "Relay",
        items: [{ uniqueName: PRIMED_FLOW_STORE, ducats: 350, credits: 110_000 }],
      },
      {
        id: `d${t1}`,
        activation: t1,
        expiry: t1 + 48 * 3_600_000,
        node: "Relay",
        items: [{ uniqueName: PRIMED_FLOW_CANONICAL, ducats: 350, credits: 110_000 }],
      },
      {
        id: `d${t1 + 1}`,
        activation: t1 + 1,
        expiry: t1 + 48 * 3_600_000,
        node: "Relay",
        items: [{ uniqueName: OTHER_ITEM, ducats: 400, credits: 150_000 }],
      },
    ],
    lastSeen: [
      {
        uniqueName: PRIMED_FLOW_CANONICAL,
        ducats: 350,
        credits: 110_000,
        visitId: `d${t2}`,
        lastSeen: t2,
      },
    ],
  };

  it("collects, deduplicates, and sorts visit timestamps across history and live trader", () => {
    const liveTrader: VaultTrader = {
      activation: new Date(t3).toISOString(),
      expiry: new Date(t3 + 48 * 3_600_000).toISOString(),
      location: "Relay",
      inventory: [{ uniqueName: PRIMED_FLOW_STORE, item: "Primed Flow" }],
    };

    expect(collectBaroVisitTimes(PRIMED_FLOW_CANONICAL, history, liveTrader, t3 + 1000)).toEqual([
      t1,
      t2,
      t3,
    ]);
  });

  it("ignores future live trader activations and missing items", () => {
    const futureTrader: VaultTrader = {
      activation: new Date(future).toISOString(),
      expiry: new Date(future + 48 * 3_600_000).toISOString(),
      location: "Relay",
      inventory: [{ uniqueName: PRIMED_FLOW_CANONICAL, item: "Primed Flow" }],
    };

    expect(collectBaroVisitTimes(PRIMED_FLOW_CANONICAL, history, futureTrader, t3 + 1000)).toEqual([
      t1,
      t2,
    ]);
    expect(collectBaroVisitTimes(null, history, futureTrader, t3 + 1000)).toEqual([]);
  });
});

describe("projectBaroVisits", () => {
  const DAY_MS = 86_400_000;
  const HOUR_MS = 3_600_000;

  it("snaps daily chart markers to their arrival day bucket", () => {
    const d0 = Date.UTC(2026, 9, 1, 0, 0, 0);
    const rows = [
      { time: d0, median: 100 },
      { time: d0 + DAY_MS, median: 60 },
      { time: d0 + 2 * DAY_MS, median: 40 },
    ];
    const xAt = (i: number) => i * 100;
    const priceY = (v: number) => 200 - v;

    const visitAtNoon = d0 + DAY_MS / 2;
    const before = d0 - HOUR_MS;
    const inLastBucket = d0 + 2 * DAY_MS + 6 * HOUR_MS;
    const afterLastBucket = d0 + 3 * DAY_MS;

    expect(
      projectBaroVisits(
        rows,
        [before, visitAtNoon, inLastBucket, afterLastBucket],
        xAt,
        priceY,
        DAY_MS,
      ),
    ).toEqual([
      { time: visitAtNoon, x: 0, lineY: 100 },
      { time: inLastBucket, x: 200, lineY: 160 },
    ]);
  });

  it("places exact-hour visits directly on hourly chart points", () => {
    const h0 = Date.UTC(2026, 9, 2, 12, 0, 0);
    const rows = [
      { time: h0, median: 90 },
      { time: h0 + HOUR_MS, median: 75 },
      { time: h0 + 2 * HOUR_MS, median: 50 },
    ];
    const xAt = (i: number) => 50 + i * 20;
    const priceY = (v: number) => 300 - v * 2;

    expect(projectBaroVisits(rows, [h0 + HOUR_MS], xAt, priceY, HOUR_MS)).toEqual([
      { time: h0 + HOUR_MS, x: 70, lineY: 150 },
    ]);
  });
});

describe("hasBaroVisitInBucket", () => {
  it("checks whether a visit timestamp falls inside the bucket range", () => {
    const start = Date.UTC(2026, 9, 2, 0, 0, 0);
    const visit = start + 13 * 3_600_000;
    expect(hasBaroVisitInBucket(start, [visit], 86_400_000)).toBe(true);
    expect(hasBaroVisitInBucket(start + 86_400_000, [visit], 86_400_000)).toBe(false);
    expect(hasBaroVisitInBucket(start + 13 * 3_600_000, [visit], 3_600_000)).toBe(true);
    expect(hasBaroVisitInBucket(start + 14 * 3_600_000, [visit], 3_600_000)).toBe(false);
  });
});
