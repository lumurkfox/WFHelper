import type { MessageKey, Translator } from "../i18n.js";
import type { PriceSuggestion, WorkbenchStrategyId } from "./pricingStrategies.js";

export const STRATEGY_KEYS: Record<WorkbenchStrategyId, MessageKey> = {
  "match-cheapest": "workbench.strategy.match-cheapest",
  "cheapest-minus-one": "workbench.strategy.cheapest-minus-one",
  "percent-offset": "workbench.strategy.percent-offset",
  "bounded-cheapest-average": "workbench.strategy.bounded-cheapest-average",
  "median-48h": "workbench.strategy.median-48h",
  "median-90d": "workbench.strategy.median-90d",
  "target-margin": "workbench.strategy.target-margin",
  manual: "workbench.strategy.manual",
};

export function ignoredListingsLabel(inputs: PriceSuggestion["inputs"], t: Translator): string {
  const { outliersIgnored: count, lowestIgnored: price } = inputs;
  if (count == null || count <= 0 || price == null) return "";
  return t(
    count === 1 ? "workbench.row.outliersIgnoredOne" : "workbench.row.outliersIgnoredOther",
    {
      count,
      price,
    },
  );
}

export function suggestionTooltip({ inputs, strategyId }: PriceSuggestion, t: Translator): string {
  const { cheapest, listingsConsidered: count, average, median, medianDays, costPlat } = inputs;
  const { currentPrice, listingsBelowCurrent: below } = inputs;
  const parts: string[] = [];
  if (cheapest != null) {
    const key =
      count === 1
        ? "workbench.suggestionInputs.lowestOne"
        : "workbench.suggestionInputs.lowestOther";
    parts.push(t(key, { price: cheapest, count }));
  }
  const ignored = ignoredListingsLabel(inputs, t);
  if (ignored) parts.push(ignored);
  if (average != null) parts.push(t("workbench.suggestionInputs.average", { price: average }));
  if (median != null) {
    const key =
      strategyId === "median-48h"
        ? "workbench.row.median48h"
        : "workbench.suggestionInputs.median90d";
    parts.push(t(key, { price: Math.round(median) }));
    if (medianDays != null) parts.push(t("workbench.suggestionInputs.days", { count: medianDays }));
  }
  if (costPlat != null) parts.push(t("workbench.suggestionInputs.cost", { price: costPlat }));
  if (currentPrice != null)
    parts.push(t("workbench.suggestionInputs.current", { price: currentPrice }));
  if (below != null) parts.push(t("workbench.suggestionInputs.below", { count: below }));
  return parts.join(" · ");
}
