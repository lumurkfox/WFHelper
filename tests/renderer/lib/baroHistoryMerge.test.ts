import { describe, expect, it } from "vitest";

import type { BaroHistory } from "../../../config/shared/baroHistory.js";
import { BARO_HISTORY_SEED } from "../../../src/data/baroHistorySeed.js";
import { mergeBaroHistories } from "../../../src/lib/world/baroHistoryMerge.js";

const ITEM_A = "/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert";
const ITEM_B = "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponCritChanceModExpert";

describe("BARO_HISTORY_SEED", () => {
  it("passes validation, starts in Jan 2025, stops before Oct 2 2026, and excludes TennoCon", () => {
    expect(BARO_HISTORY_SEED).not.toBeNull();
    const seed = BARO_HISTORY_SEED!;
    expect(seed.visits.length).toBeGreaterThanOrEqual(40);
    expect(seed.coverageStart).not.toBeNull();

    const startIso = new Date(seed.coverageStart!).toISOString();
    expect(startIso.startsWith("2025-01-")).toBe(true);

    const cutoff = Date.UTC(2026, 9, 2, 0, 0, 0);
    const tennoConDates = new Set(["2025-07-19", "2026-07-11"]);
    for (const visit of seed.visits) {
      expect(visit.activation).toBeLessThan(cutoff);
      const day = new Date(visit.activation).toISOString().slice(0, 10);
      expect(tennoConDates.has(day)).toBe(false);
      for (const item of visit.items) {
        expect(item.uniqueName.includes("BaroTreasureBox")).toBe(false);
      }
    }
    for (const entry of seed.lastSeen) {
      expect(entry.uniqueName.includes("BaroTreasureBox")).toBe(false);
    }
  });
});

describe("mergeBaroHistories", () => {
  const t1 = Date.UTC(2025, 0, 10, 14, 0, 0);
  const t2 = Date.UTC(2026, 9, 2, 13, 0, 0);
  const t3 = Date.UTC(2026, 9, 16, 13, 0, 0);

  const seed: BaroHistory = {
    version: 1,
    updatedAt: t2,
    coverageStart: t1,
    visits: [
      {
        id: `d${t2}`,
        activation: t2,
        expiry: t2 + 48 * 3_600_000,
        node: "",
        items: [{ uniqueName: ITEM_A, ducats: 300, credits: 100_000 }],
      },
      {
        id: `d${t1}`,
        activation: t1,
        expiry: t1 + 48 * 3_600_000,
        node: "",
        items: [{ uniqueName: ITEM_A, ducats: 350, credits: 110_000 }],
      },
    ],
    lastSeen: [
      { uniqueName: ITEM_A, ducats: 300, credits: 100_000, visitId: `d${t2}`, lastSeen: t2 },
    ],
  };

  const live: BaroHistory = {
    version: 1,
    updatedAt: t3 + 5000,
    coverageStart: t2,
    visits: [
      {
        id: `d${t3}`,
        activation: t3,
        expiry: t3 + 48 * 3_600_000,
        node: "Orcus Relay",
        items: [{ uniqueName: ITEM_B, ducats: 400, credits: 150_000 }],
      },
      {
        id: `d${t2}`,
        activation: t2,
        expiry: t2 + 48 * 3_600_000,
        node: "Larunda Relay",
        items: [{ uniqueName: ITEM_A, ducats: 350, credits: 110_000 }],
      },
    ],
    lastSeen: [
      { uniqueName: ITEM_A, ducats: 350, credits: 110_000, visitId: `d${t2}`, lastSeen: t2 },
      { uniqueName: ITEM_B, ducats: 400, credits: 150_000, visitId: `d${t3}`, lastSeen: t3 },
    ],
  };

  it("handles nulls cleanly", () => {
    expect(mergeBaroHistories(null, null)).toBeNull();
    expect(mergeBaroHistories(seed, null)).toBe(seed);
    expect(mergeBaroHistories(null, live)).toBe(live);
  });

  it("deduplicates visits, prefers live on overlap, and preserves earliest coverageStart", () => {
    const merged = mergeBaroHistories(seed, live)!;
    expect(merged.updatedAt).toBe(live.updatedAt);
    expect(merged.coverageStart).toBe(t1);
    expect(merged.visits.map((v) => v.activation)).toEqual([t3, t2, t1]);
    // Overlapping visit prefers live node and prices.
    expect(merged.visits[1].node).toBe("Larunda Relay");
    expect(merged.visits[1].items[0].ducats).toBe(350);
    // lastSeen retains both items and prefers live on tie.
    expect(merged.lastSeen).toHaveLength(2);
    expect(merged.lastSeen.find((e) => e.uniqueName === ITEM_A)?.ducats).toBe(350);
    expect(merged.lastSeen.find((e) => e.uniqueName === ITEM_B)?.lastSeen).toBe(t3);
  });
});
