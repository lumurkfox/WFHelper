import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_SCAN_PROFILE,
  normalizeScanProfile,
  recommendScanProfile,
  SCAN_PROFILES,
  SCAN_REST_RATIO,
} from "../../config/shared/scanProfile";
import {
  createScanPacer,
  MAX_REST_MS,
  MIN_SLEEP_MS,
  setScanProfile,
} from "../../services/scanPace";

function fakeClock() {
  let t = 0;
  const sleeps: number[] = [];
  return {
    now: () => t,
    work: (ms: number) => {
      t += ms;
    },
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

/** A clock whose sleep rounds up to whole milliseconds, the way setTimeout does. */
function nodeLikeClock() {
  const clock = fakeClock();
  let slept = 0;
  return {
    ...clock,
    sleep: async (ms: number) => {
      const actual = Math.max(1, Math.ceil(ms));
      slept += actual;
      clock.work(actual);
    },
    slept: () => slept,
  };
}

async function thousandTinyReads(profile: "high" | "balanced" | "low") {
  setScanProfile(profile);
  const clock = nodeLikeClock();
  const pacer = createScanPacer(clock.now, clock.sleep);
  for (let i = 0; i < 1000; i++) {
    clock.work(0.1);
    await pacer.rest();
  }
  return clock;
}

afterEach(() => setScanProfile(DEFAULT_SCAN_PROFILE));

describe("scan pacer", () => {
  it("never waits on the high-end profile", async () => {
    setScanProfile("high");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(40);
    await pacer.rest();
    expect(clock.sleeps).toEqual([]);
  });

  it("rests in proportion to the work since the last rest", async () => {
    setScanProfile("low");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(40);
    await pacer.rest();
    clock.work(10);
    await pacer.rest();
    // The rest itself is not counted as work for the next one.
    expect(clock.sleeps).toEqual([40 * SCAN_REST_RATIO.low, 10 * SCAN_REST_RATIO.low]);
  });

  it("halves the machine share on balanced", async () => {
    setScanProfile("balanced");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(40);
    await pacer.rest();
    expect(clock.sleeps).toEqual([40]);
  });

  it("caps one rest so a stalled read cannot park the scan", async () => {
    setScanProfile("low");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(10_000);
    await pacer.rest();
    expect(clock.sleeps).toEqual([MAX_REST_MS]);
  });

  it("does not over-rest on thousands of sub-millisecond reads", async () => {
    // 1,000 reads of 0.1 ms is 100 ms of work: 300 ms of rest on low, 100 on balanced.
    expect(Math.abs((await thousandTinyReads("low")).slept() - 300)).toBeLessThanOrEqual(2);
    expect(Math.abs((await thousandTinyReads("balanced")).slept() - 100)).toBeLessThanOrEqual(2);
    const high = await thousandTinyReads("high");
    expect(high.sleeps).toEqual([]);
    expect(high.slept()).toBe(0);
  });

  it("skips rests shorter than the sleep floor and carries them forward", async () => {
    setScanProfile("balanced");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(0.4);
    await pacer.rest();
    clock.work(0.4);
    await pacer.rest();
    expect(clock.sleeps).toEqual([]);
    clock.work(0.4);
    await pacer.rest();
    expect(clock.sleeps).toHaveLength(1);
    expect(clock.sleeps[0]).toBeGreaterThanOrEqual(MIN_SLEEP_MS);
  });

  it("picks up a profile change in a scan already running", async () => {
    setScanProfile("high");
    const clock = fakeClock();
    const pacer = createScanPacer(clock.now, clock.sleep);
    clock.work(20);
    await pacer.rest();
    setScanProfile("low");
    clock.work(20);
    await pacer.rest();
    expect(clock.sleeps).toEqual([20 * SCAN_REST_RATIO.low]);
  });
});

describe("scan profiles", () => {
  it("orders profiles from fastest to gentlest", () => {
    const ratios = SCAN_PROFILES.map((p) => SCAN_REST_RATIO[p]);
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
    expect(SCAN_REST_RATIO.high).toBe(0);
  });

  it("keeps known values and falls back on anything else", () => {
    expect(normalizeScanProfile("low", "high")).toBe("low");
    expect(normalizeScanProfile("turbo", "balanced")).toBe("balanced");
    expect(normalizeScanProfile(undefined, 3)).toBe(DEFAULT_SCAN_PROFILE);
  });

  it.each([
    [31.9, 16, "high"],
    [63.8, 32, "high"],
    [31.9, 8, "balanced"],
    [15.9, 16, "balanced"],
    [15.9, 6, "balanced"],
    [7.9, 16, "low"],
    [15.9, 4, "low"],
    [0, 0, "low"],
  ] as const)("recommends for %s GiB and %s threads: %s", (ram, threads, expected) => {
    expect(recommendScanProfile(ram, threads)).toBe(expected);
  });
});
