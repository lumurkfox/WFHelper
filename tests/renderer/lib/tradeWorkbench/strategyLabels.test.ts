import { get } from "svelte/store";
import { describe, expect, it } from "vitest";

import { tr } from "../../../../src/lib/i18n.js";
import type { PriceSuggestion } from "../../../../src/lib/tradeWorkbench/pricingStrategies.js";
import { suggestionTooltip } from "../../../../src/lib/tradeWorkbench/strategyLabels.js";

const t = get(tr);
const suggestion: PriceSuggestion = {
  strategyId: "median-48h",
  price: 64,
  confidence: 0.5,
  inputs: { cheapest: null, listingsConsidered: 0 },
};

describe("suggestionTooltip", () => {
  it("shows the filtered book, ignored listing, median and current price", () => {
    const inputs = {
      cheapest: 59,
      listingsConsidered: 4,
      outliersIgnored: 1,
      lowestIgnored: 1,
      median: 63.5,
      currentPrice: 70,
      listingsBelowCurrent: 0,
    };
    expect(suggestionTooltip({ ...suggestion, inputs }, t)).toBe(
      "Lowest 59p from 4 listings · ignored 1 listing at 1p · 48h avg sale 64p · current 70p · 0 below current price",
    );
  });

  it("pluralizes the two listing counts independently", () => {
    const inputs = {
      cheapest: 59,
      listingsConsidered: 1,
      outliersIgnored: 2,
      lowestIgnored: 1,
      average: 59,
    };
    expect(
      suggestionTooltip({ ...suggestion, strategyId: "bounded-cheapest-average", inputs }, t),
    ).toBe("Lowest 59p from 1 listing · ignored 2 listings starting at 1p · average 59p");
  });

  it("distinguishes days with sales from the median window", () => {
    const inputs = { ...suggestion.inputs, median: 60, medianDays: 12 };
    expect(suggestionTooltip({ ...suggestion, strategyId: "median-90d", inputs }, t)).toBe(
      "90d median 60p · trading days with sales: 12",
    );
  });

  it("omits absent prices and keeps a zero cost", () => {
    const inputs = { ...suggestion.inputs, costPlat: 0, outliersIgnored: 0 };
    expect(suggestionTooltip({ ...suggestion, strategyId: "target-margin", inputs }, t)).toBe(
      "cost 0p",
    );
  });
});
