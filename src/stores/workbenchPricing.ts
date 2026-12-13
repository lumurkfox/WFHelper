import { get, writable, type Readable } from "svelte/store";
import { readStoredJson, writeStorage } from "../lib/persistence.js";
import {
  BOUNDED_AVERAGE_DEFAULTS,
  DEFAULT_DAMPING_RULE,
  WORKBENCH_STRATEGY_IDS,
  type WorkbenchStrategyId,
} from "../lib/tradeWorkbench/pricingStrategies.js";
import { DEFAULT_SALES_FLOOR_PERCENT } from "../lib/tradeWorkbench/queueModel.js";

const STORAGE_KEY = "workbench.pricing";

const defaultGuards = {
  dampMinBelow: DEFAULT_DAMPING_RULE.minListingsBelow,
  dampMaxPercent: DEFAULT_DAMPING_RULE.maxDropPercent,
  dampMaxPlat: DEFAULT_DAMPING_RULE.maxDropPlat,
  outlierPercent: DEFAULT_DAMPING_RULE.outlierPercent,
  salesFloorPercent: DEFAULT_SALES_FLOOR_PERCENT,
};

export const DEFAULT_WORKBENCH_PRICING = {
  strategyId: "cheapest-minus-one" as WorkbenchStrategyId,
  percentOffset: -5,
  averageCount: BOUNDED_AVERAGE_DEFAULTS.count,
  averageThreshold: BOUNDED_AVERAGE_DEFAULTS.thresholdPercent,
  marginPercent: 20,
  medianOffset: 0,
  ...defaultGuards,
};

type Pricing = typeof DEFAULT_WORKBENCH_PRICING;
type NumberField = Exclude<keyof Pricing, "strategyId">;

const numberFields: Record<NumberField, { min?: number; max?: number; integer?: true }> = {
  percentOffset: {},
  averageCount: { min: 1, integer: true },
  averageThreshold: { min: 0 },
  marginPercent: {},
  medianOffset: { integer: true },
  dampMinBelow: { min: 0, integer: true },
  dampMaxPercent: { min: 1 },
  dampMaxPlat: { min: 1, integer: true },
  outlierPercent: { min: 0, max: 99 },
  salesFloorPercent: { min: 0, max: 100 },
};

export function isValidPricingField(key: NumberField, value: unknown): boolean {
  const { min = -Infinity, max = Infinity, integer } = numberFields[key];
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!integer || Number.isInteger(value))
  );
}

function normalize(parsed: unknown, fallback: Pricing): Pricing {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...fallback };
  const fields = parsed as Record<string, unknown>;
  function numeric(key: NumberField): number {
    const value = fields[key];
    return typeof value === "number" && isValidPricingField(key, value) ? value : fallback[key];
  }

  return {
    strategyId:
      WORKBENCH_STRATEGY_IDS.find((id) => id === fields.strategyId) ?? fallback.strategyId,
    percentOffset: numeric("percentOffset"),
    averageCount: numeric("averageCount"),
    averageThreshold: numeric("averageThreshold"),
    marginPercent: numeric("marginPercent"),
    medianOffset: numeric("medianOffset"),
    dampMinBelow: numeric("dampMinBelow"),
    dampMaxPercent: numeric("dampMaxPercent"),
    dampMaxPlat: numeric("dampMaxPlat"),
    outlierPercent: numeric("outlierPercent"),
    salesFloorPercent: numeric("salesFloorPercent"),
  };
}

export function normalizeWorkbenchPricing(parsed: unknown): Pricing {
  return normalize(parsed, DEFAULT_WORKBENCH_PRICING);
}

const store = writable(
  readStoredJson(STORAGE_KEY, normalizeWorkbenchPricing, () => ({ ...DEFAULT_WORKBENCH_PRICING })),
);
export const workbenchPricing: Readable<Pricing> = { subscribe: store.subscribe };

export function setWorkbenchPricing(
  next: { strategyId: WorkbenchStrategyId } & Record<NumberField, number | null | undefined>,
): void {
  // Clearing an input mid-edit keeps its last valid value while other fields can still change.
  const normalized = normalize(next, get(store));
  writeStorage(STORAGE_KEY, JSON.stringify(normalized));
  store.set(normalized);
}

export function guardsAtDefaults(settings: typeof defaultGuards): boolean {
  return (Object.keys(defaultGuards) as (keyof typeof defaultGuards)[]).every(
    (key) => settings[key] === defaultGuards[key],
  );
}
