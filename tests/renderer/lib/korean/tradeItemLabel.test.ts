import { get } from "svelte/store";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildTradeNameIndex,
  localizedTradeItemName,
} from "../../../../config/shared/korean/tradeNames.js";
import { setGameLanguage } from "../../../../src/lib/gameLanguage.js";
import { tradeItemLabel } from "../../../../src/lib/korean/tradeItemLabel.js";
import { itemDb } from "../../../../src/stores/data.js";

describe("localizedTradeItemName relic fallback", () => {
  const index = buildTradeNameIndex({});

  it("builds the Korean relic name only when asked to", () => {
    expect(localizedTradeItemName("Lith C15 Relic", index, true)).toBe("리스 C15 성유물");
    expect(localizedTradeItemName("Lith C15 Relic", index, false)).toBe("Lith C15 Relic");
    expect(localizedTradeItemName("Neo C12 Relic +2", index, false)).toBe("Neo C12 Relic +2");
  });
});

describe("tradeItemLabel", () => {
  afterEach(() => {
    setGameLanguage("auto");
    itemDb.set({});
  });

  it("keeps relic names in English for an English game language", () => {
    setGameLanguage("en");
    itemDb.set({});
    const label = get(tradeItemLabel);
    expect(label("Lith C15 Relic")).toBe("Lith C15 Relic");
    expect(label("Meso D10 Relic")).toBe("Meso D10 Relic");
    expect(label("Lith C15 Relic [RADIANT]")).toBe("Lith C15 Relic [RADIANT]");
  });

  it("names relics in Korean for a Korean game language", () => {
    setGameLanguage("ko");
    itemDb.set({});
    expect(get(tradeItemLabel)("Neo C12 Relic")).toBe("네오 C12 성유물");
  });

  it("keeps relic names in English for other game languages", () => {
    setGameLanguage("de");
    expect(get(tradeItemLabel)("Axi A1 Relic")).toBe("Axi A1 Relic");
  });
});
