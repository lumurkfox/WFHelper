import { describe, expect, it } from "vitest";

import { overlayMessages, setOverlayLocale } from "../../../ipc/overlayI18n";
import es from "../../../src/i18n/es.json";
import { en } from "../../../src/i18n/en";

// Dedicated Spanish catalogue suite (mirrors tests/main/korean/i18nKo.test.ts)
// so upstream i18n tests stay untouched for easier merges.

const ENGLISH_ONLY = [
  "common.whisperBuy",
  "common.whisperSell",
  "common.whisperBuyBulk",
  "common.whisperSellBulk",
];

const placeholders = (value: string): string[] =>
  [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

const dict: Record<string, string> = es;

describe("Spanish catalogue", () => {
  it("keeps placeholders identical to English", () => {
    const mismatched = Object.entries(dict)
      .filter(([key, value]) => {
        const source = en[key as keyof typeof en];
        return source !== undefined && placeholders(source).join() !== placeholders(value).join();
      })
      .map(([key]) => key);

    expect(mismatched).toEqual([]);
  });

  it("has no entry for strings sent to other players", () => {
    for (const key of ENGLISH_ONLY) expect(dict).not.toHaveProperty(key);
  });

  it("has no key English does not define", () => {
    expect(Object.keys(dict).filter((key) => !(key in en))).toEqual([]);
  });

  it("leaves a key out rather than copying the English text", () => {
    const copied = Object.entries(dict)
      .filter(([key, value]) => en[key as keyof typeof en] === value)
      .map(([key]) => key);

    expect(copied).toEqual([]);
  });

  it("spells ellipses as three ASCII dots", () => {
    expect(Object.keys(dict).filter((key) => dict[key].includes("…"))).toEqual([]);
  });

  it("keeps the reward legend tooltip aligned with the card tooltip", () => {
    expect(dict["relics.rewardNotNeeded"].toLowerCase()).toContain(
      dict["relics.rewardLegend.notNeededTitle"].toLowerCase(),
    );
  });

  it("resolves non-empty overlay messages when Spanish is active", () => {
    setOverlayLocale("es");
    const { locale, messages } = overlayMessages();
    expect(locale).toBe("es");
    expect(Object.keys(messages).length).toBeGreaterThan(0);
    expect(messages["overlay.riven.waitingForRoll"]).toBe(dict["overlay.riven.waitingForRoll"]);
    const blank = Object.entries(messages)
      .filter(([, value]) => typeof value !== "string" || !value.trim())
      .map(([key]) => key);
    expect(blank).toEqual([]);
    setOverlayLocale("en");
  });
});
