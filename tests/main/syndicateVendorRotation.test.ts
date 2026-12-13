import { expect, it, vi } from "vitest";
import { currentRotationIndex, nextRotationAt } from "../../config/shared/syndicateVendorRotation";
import type { VendorCadence } from "../../config/shared/syndicateWikiTypes";
import { computeSteelPathHonors } from "../../services/worldStateSteelPath";

const weekly = { kind: "rotating", periodHours: 168, anchor: "2020-11-16T00:00:00.000Z" } as const;

it.each([
  ["2020-11-08T23:59:59.999Z", -2, "2020-11-09T00:00:00.000Z"],
  ["2020-11-15T23:59:59.999Z", -1, weekly.anchor],
  [weekly.anchor, 0, "2020-11-23T00:00:00.000Z"],
  ["2026-12-06T23:59:59.999Z", 315, "2026-12-07T00:00:00.000Z"],
  ["2026-12-07T00:00:00.000Z", 316, "2026-12-14T00:00:00.000Z"],
])("finds the current week and strictly later Monday at %s", (now, index, next) => {
  expect(currentRotationIndex(weekly, Date.parse(now))).toBe(index);
  expect(nextRotationAt(weekly, Date.parse(now))).toBe(Date.parse(next));
});

it("counts Bird 3 shard weeks from their own anchor", () => {
  const shards = { ...weekly, anchor: "2022-09-12T00:00:00.000Z" };
  const start = Date.parse(shards.anchor);
  expect(currentRotationIndex(shards, start)).toBe(0);
  expect(nextRotationAt(shards, start)).toBe(Date.parse("2022-09-19T00:00:00.000Z"));
});

it.each<VendorCadence>([
  { kind: "static" },
  { kind: "rotating", periodHours: 8, anchor: null },
  { kind: "rotating", periodHours: 24, anchor: null },
])("omits countdowns and indices for %o", (cadence) => {
  expect(currentRotationIndex(cadence, 0)).toBeNull();
  expect(nextRotationAt(cadence, 0)).toBeNull();
});

it("matches the Steel Path Honors reward index", () => {
  const now = Date.parse("2026-12-07T00:00:00.000Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const honors = computeSteelPathHonors();
    const index = currentRotationIndex(weekly, now)!;
    expect(index).toBe(316);
    expect(index % 8).toBe(4);
    expect(honors.rotation.indexOf(honors.currentReward)).toBe(index % 8);
  } finally {
    clock.mockRestore();
  }
});
