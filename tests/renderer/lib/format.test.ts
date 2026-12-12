import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cycleTimeDisplay,
  formatBuildTime,
  formatNumber,
  formatOwnedNeeded,
  formatTimeRemaining,
  nextDailyResetUtc,
  nextWeeklyResetUtc,
  parseIsoDate,
  timeTo,
  timeToStrict,
} from "../../../src/lib/format.js";

describe("format helpers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-02T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("parses ISO dates safely", () => {
    expect(parseIsoDate("2026-03-02T10:30:00Z")?.toISOString()).toBe("2026-03-02T10:30:00.000Z");
    expect(parseIsoDate("not-a-date")).toBeNull();
    expect(parseIsoDate(null)).toBeNull();
  });

  it("formats countdown strings", () => {
    const target = new Date(Date.now() + (2 * 3600 + 5 * 60 + 9) * 1000);
    expect(timeTo(target)).toBe("2h 5m 9s");
    expect(timeToStrict(target)).toBe("2h 5m 9s");

    const shortTarget = new Date(Date.now() + (8 * 60 + 30) * 1000);
    expect(timeToStrict(shortTarget)).toBe("8m 30s");
  });

  it("formats compact numeric values", () => {
    expect(formatNumber(950)).toBe("950");
    expect(formatNumber(12_500)).toBe("12.5K");
    expect(formatNumber(2_200_000)).toBe("2.2M");
  });

  it("spells out a four-digit count instead of rounding it to the hundred", () => {
    expect(formatNumber(1_234, "en-US")).toBe("1,234");
    expect(formatNumber(1_000, "en-US")).toBe("1,000");
    expect(formatNumber(9_999, "en-US")).toBe("9,999");
  });

  it("handles unit thresholds without 1000.0K or trailing .0", () => {
    expect(formatNumber(10_000)).toBe("10K");
    expect(formatNumber(999_949)).toBe("999.9K");
    expect(formatNumber(999_950)).toBe("1M");
    expect(formatNumber(1_000_000)).toBe("1M");
    expect(formatNumber(1_100_000)).toBe("1.1M");
  });

  it("pairs owned and needed without letting compact forms hide a shortfall", () => {
    // Just below, just above: both compact to "50K", so spell the pair out.
    expect(formatOwnedNeeded(49_999, 50_000, "en-US")).toEqual({
      owned: "49,999",
      needed: "50,000",
    });
    expect(formatOwnedNeeded(50_001, 50_000, "en-US")).toEqual({
      owned: "50,001",
      needed: "50,000",
    });
    expect(formatOwnedNeeded(24_999, 25_000, "en-US")).toEqual({
      owned: "24,999",
      needed: "25,000",
    });
    expect(formatOwnedNeeded(29_999, 30_000, "en-US")).toEqual({
      owned: "29,999",
      needed: "30,000",
    });
    // Equal values and far-apart values keep the compact form.
    expect(formatOwnedNeeded(50_000, 50_000, "en-US")).toEqual({ owned: "50K", needed: "50K" });
    expect(formatOwnedNeeded(15_328_594, 50_000, "en-US")).toEqual({
      owned: "15.3M",
      needed: "50K",
    });
    // Below the compact threshold nothing changes.
    expect(formatOwnedNeeded(4, 5, "en-US")).toEqual({ owned: "4", needed: "5" });
    expect(formatOwnedNeeded(1_234, 9_999, "en-US")).toEqual({ owned: "1,234", needed: "9,999" });
  });

  it("formats remaining duration for foundry cards", () => {
    const end = new Date(Date.now() + (49 * 3600 + 10 * 60) * 1000);
    expect(formatTimeRemaining(end)).toBe("2d 1h");
  });

  it("formats build durations consistently", () => {
    expect(formatBuildTime(45)).toBe("45s");
    expect(formatBuildTime(3600)).toBe("1h");
    expect(formatBuildTime(49 * 3600 + 10 * 60)).toBe("2d 1h 10m");
  });

  it("computes daily and weekly UTC reset boundaries", () => {
    const now = new Date("2026-03-04T12:34:56Z"); // Wednesday
    expect(nextDailyResetUtc(now).toISOString()).toBe("2026-03-05T00:00:00.000Z");
    expect(nextWeeklyResetUtc(now).toISOString()).toBe("2026-03-09T00:00:00.000Z");
  });

  it("prefers expiry-driven cycle countdown and falls back to API time only without expiry", () => {
    expect(cycleTimeDisplay("1h 22m", "2026-03-02T01:00:00Z")).toBe("1h 0m 0s");
    expect(cycleTimeDisplay("1h 22m", null)).toBe("1h 22m");
    expect(cycleTimeDisplay("47m", "not-a-date")).toBe("47m");
    expect(cycleTimeDisplay("0m 0s", null)).toBe("N/A");
  });
});
