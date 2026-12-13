import { describe, expect, it } from "vitest";

import {
  itemImageFirstSource,
  shouldRetryItemImageFallback,
  shouldStartWithItemImageFallback,
} from "../../../src/lib/inventory/cardImage.js";

describe("shouldStartWithItemImageFallback", () => {
  it("starts with the fallback when there is no primary image", () => {
    const firstSrc = itemImageFirstSource(null, "Serration");
    expect(shouldStartWithItemImageFallback(firstSrc, "fallback", false, false)).toBe(true);
  });

  it("leaves the primary and Forma sources first in line", () => {
    for (const firstSrc of ["primary", itemImageFirstSource(null, "Aura Forma")]) {
      expect(shouldStartWithItemImageFallback(firstSrc, "fallback", false, false)).toBe(false);
    }
  });

  it("requires an available fallback and no active or failed attempt", () => {
    expect(shouldStartWithItemImageFallback(null, null, false, false)).toBe(false);
    expect(shouldStartWithItemImageFallback(null, "fallback", false, true)).toBe(false);
    expect(shouldStartWithItemImageFallback(null, "fallback", true, false)).toBe(false);
  });
});

describe("shouldRetryItemImageFallback", () => {
  it("tries a fallback that arrives after the primary image failed", () => {
    expect(shouldRetryItemImageFallback(true, "primary", "late", null)).toBe(true);
  });

  it("tries a replacement after a previous fallback failed", () => {
    expect(shouldRetryItemImageFallback(true, "primary", "new", "old")).toBe(true);
  });

  it("does not retry the same failed fallback", () => {
    expect(shouldRetryItemImageFallback(true, "primary", "old", "old")).toBe(false);
  });

  it("only retries a different fallback when there was no primary image", () => {
    expect(shouldRetryItemImageFallback(true, null, "old", "old")).toBe(false);
    expect(shouldRetryItemImageFallback(true, null, "new", "old")).toBe(true);
  });

  it("does not retry the primary URL as a fallback", () => {
    expect(shouldRetryItemImageFallback(true, "primary", "primary", null)).toBe(false);
  });

  it("stays failed when the fallback disappears", () => {
    expect(shouldRetryItemImageFallback(true, "primary", null, "old")).toBe(false);
  });

  it("leaves a working image alone", () => {
    expect(shouldRetryItemImageFallback(false, "primary", "late", null)).toBe(false);
  });
});
