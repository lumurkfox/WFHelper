import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import {
  DEFAULT_SALES_FLOOR_PERCENT,
  rowHeldBySalesFloor,
  type WorkbenchQueueRow,
} from "../../../src/lib/tradeWorkbench/queueModel.js";

const STORAGE_KEY = "workbench.pricing";
const custom = {
  strategyId: "median-90d",
  percentOffset: -7.5,
  averageCount: 8,
  averageThreshold: 12,
  marginPercent: 30,
  medianOffset: -2,
  dampMinBelow: 4,
  dampMaxPercent: 20,
  dampMaxPlat: 35,
  outlierPercent: 99,
  salesFloorPercent: 100,
} as const;

let storage: Map<string, string>;

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

async function loadStore(stored?: string) {
  if (stored !== undefined) storage.set(STORAGE_KEY, stored);
  vi.resetModules();
  return await import("../../../src/stores/workbenchPricing.js");
}

describe("loading workbench pricing", () => {
  it("starts with the original queue defaults on first use", async () => {
    const { workbenchPricing } = await loadStore();
    expect(get(workbenchPricing)).toEqual({
      strategyId: "cheapest-minus-one",
      percentOffset: -5,
      averageCount: 5,
      averageThreshold: 10,
      marginPercent: 20,
      medianOffset: 0,
      dampMinBelow: 3,
      dampMaxPercent: 15,
      dampMaxPlat: 30,
      outlierPercent: 40,
      salesFloorPercent: 60,
    });
  });

  it.each(["{broken", "null", "[]", "42", '"manual"'])("defaults on %s", async (raw) => {
    const mod = await loadStore(raw);
    expect(get(mod.workbenchPricing)).toEqual(mod.DEFAULT_WORKBENCH_PRICING);
  });

  it("defaults only the missing fields and unknown strategy", async () => {
    const mod = await loadStore(JSON.stringify({ strategyId: "unknown", marginPercent: -5 }));
    expect(get(mod.workbenchPricing)).toEqual({
      ...mod.DEFAULT_WORKBENCH_PRICING,
      marginPercent: -5,
    });
  });

  it("rejects wrong types and non-finite values independently", async () => {
    const mod = await loadStore();
    expect(
      mod.normalizeWorkbenchPricing({
        strategyId: 3,
        percentOffset: NaN,
        averageCount: "4",
        averageThreshold: true,
        marginPercent: Infinity,
        medianOffset: -Infinity,
        outlierPercent: null,
        salesFloorPercent: "0",
        dampMaxPlat: 12,
      }),
    ).toEqual({ ...mod.DEFAULT_WORKBENCH_PRICING, dampMaxPlat: 12 });
  });

  it("defaults out-of-range fields without discarding valid settings", async () => {
    const mod = await loadStore(
      JSON.stringify({
        strategyId: "manual",
        averageCount: 0,
        averageThreshold: -1,
        dampMinBelow: -1,
        dampMaxPercent: 0,
        dampMaxPlat: 0,
        outlierPercent: 100,
        salesFloorPercent: 101,
      }),
    );
    expect(get(mod.workbenchPricing)).toEqual({
      ...mod.DEFAULT_WORKBENCH_PRICING,
      strategyId: "manual",
    });
    expect(mod.normalizeWorkbenchPricing({ outlierPercent: -1, salesFloorPercent: -1 })).toEqual(
      mod.DEFAULT_WORKBENCH_PRICING,
    );
  });

  it("defaults fractional values stored for integer fields", async () => {
    const mod = await loadStore(
      JSON.stringify({
        averageCount: 3.9,
        dampMinBelow: 1.1,
        medianOffset: -1.7,
        dampMaxPlat: 7.8,
      }),
    );
    expect(get(mod.workbenchPricing)).toEqual(mod.DEFAULT_WORKBENCH_PRICING);
  });

  it.each([undefined, "{broken"])("holds a low suggestion with storage %s", async (raw) => {
    const mod = await loadStore(raw);
    const { salesFloorPercent } = get(mod.workbenchPricing);
    expect(salesFloorPercent).toBe(DEFAULT_SALES_FLOOR_PERCENT);
    const row = {
      manualPrice: null,
      suggestion: { price: 5 },
      salesMedian48h: 100,
      salesFloorAcknowledgedPrice: null,
    } as WorkbenchQueueRow;
    expect(rowHeldBySalesFloor(row, salesFloorPercent)).toBe(true);
  });
});

describe("saving workbench pricing", () => {
  it.each([
    ["percentOffset", -3.5, true],
    ["averageCount", 1, true],
    ["averageCount", 2.5, false],
    ["averageThreshold", 0, true],
    ["marginPercent", 12.5, true],
    ["medianOffset", -3, true],
    ["medianOffset", -1.7, false],
    ["dampMinBelow", 0, true],
    ["dampMinBelow", 1.1, false],
    ["dampMaxPercent", 0, false],
    ["dampMaxPercent", 1, true],
    ["dampMaxPlat", 1, true],
    ["dampMaxPlat", 7.8, false],
    ["outlierPercent", 99, true],
    ["outlierPercent", 100, false],
    ["salesFloorPercent", 100, true],
    ["salesFloorPercent", 120, false],
  ] as const)("%s validity for %s is %s and matches persistence", async (key, value, valid) => {
    const mod = await loadStore();
    const expected = valid ? value : mod.DEFAULT_WORKBENCH_PRICING[key];
    expect(mod.isValidPricingField(key, value)).toBe(valid);
    mod.setWorkbenchPricing({ ...mod.DEFAULT_WORKBENCH_PRICING, [key]: value });
    expect(get(mod.workbenchPricing)[key]).toBe(expected);
    expect(JSON.parse(storage.get(STORAGE_KEY)!)[key]).toBe(expected);
    const reopened = await loadStore();
    expect(get(reopened.workbenchPricing)[key]).toBe(expected);
  });

  it("round trips the global settings without writing item cost", async () => {
    const mod = await loadStore();
    const next = { ...custom, marginCost: 25 };
    mod.setWorkbenchPricing(next);
    expect([...storage.keys()]).toEqual([STORAGE_KEY]);
    expect(JSON.parse(storage.get(STORAGE_KEY)!)).toEqual(custom);
    const reopened = await loadStore();
    expect(get(reopened.workbenchPricing)).toEqual(custom);
  });

  it("preserves zero for disabled depth, outlier and sales guards", async () => {
    const mod = await loadStore();
    const off = { ...custom, dampMinBelow: 0, outlierPercent: 0, salesFloorPercent: 0 };
    mod.setWorkbenchPricing(off);
    const reopened = await loadStore();
    expect(get(reopened.workbenchPricing)).toEqual(off);
    expect(reopened.guardsAtDefaults(get(reopened.workbenchPricing))).toBe(false);
  });

  it("keeps last valid inputs while saving other edits", async () => {
    const mod = await loadStore();
    mod.setWorkbenchPricing(custom);
    mod.setWorkbenchPricing({
      ...custom,
      averageCount: NaN,
      outlierPercent: undefined,
      salesFloorPercent: null,
      dampMaxPlat: 0,
      marginPercent: 45,
    });
    const expected = { ...custom, marginPercent: 45 };
    expect(get(mod.workbenchPricing)).toEqual(expected);
    expect(JSON.parse(storage.get(STORAGE_KEY)!)).toEqual(expected);
  });

  it("detects when any guard differs from its default", async () => {
    const { DEFAULT_WORKBENCH_PRICING: defaults, guardsAtDefaults } = await loadStore();
    expect(guardsAtDefaults(defaults)).toBe(true);
    for (const key of [
      "dampMinBelow",
      "dampMaxPercent",
      "dampMaxPlat",
      "outlierPercent",
      "salesFloorPercent",
    ] as const) {
      expect(guardsAtDefaults({ ...defaults, [key]: defaults[key] + 1 })).toBe(false);
    }
  });
});
