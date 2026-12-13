import { describe, expect, it } from "vitest";

import { FORMA_ICON_URL } from "../../../src/lib/assetUrls.js";
import {
  inventoryCardImage,
  inventoryCardShowsPlaceholder,
  itemImageFirstSource,
} from "../../../src/lib/inventory/cardImage.js";
import {
  buildInventoryViewItems,
  type InventoryBaseItem,
} from "../../../src/lib/inventoryMarket.js";

function makeItem(overrides: Partial<InventoryBaseItem> = {}) {
  const base: InventoryBaseItem = {
    name: "Sample Item",
    internalName: "/Lotus/Upgrades/Mods/Sample",
    category: "mods",
    categoryLabel: "Mod",
    rank: 0,
    maxRank: 10,
    imageUrl: "https://cdn.warframestat.us/img/sample_local.jpg",
    isPrime: false,
    masteryReq: 0,
    vaulted: false,
    tradable: true,
    description: "",
    components: [],
    drops: [],
    wikiaUrl: null,
    inventoryGroup: "mods",
    partType: "normal",
    amount: 1,
    favorite: false,
    equipped: false,
    orderPlaced: false,
    completeSets: null,
    marketSlug: "sample_item",
    marketTradable: true,
    marketThumb: "https://warframe.market/static/assets/sample_market_thumb.png",
    subtype: null,
    ...overrides,
  };
  return buildInventoryViewItems([base], {})[0];
}

describe("itemImageFirstSource", () => {
  it("prefers a supplied source even for Forma", () => {
    expect(itemImageFirstSource("thumb.png", "Forma Blueprint")).toBe("thumb.png");
  });

  it("matches Forma as a whole word regardless of case", () => {
    expect(itemImageFirstSource(undefined, "Aura FORMA")).toBe(FORMA_ICON_URL);
    expect(itemImageFirstSource("", "Formation")).toBeNull();
    expect(itemImageFirstSource(null, "Sample Item")).toBeNull();
  });
});

describe("inventoryCardShowsPlaceholder", () => {
  it("accepts a market thumbnail with DE art as a fallback", () => {
    const item = makeItem();
    expect(inventoryCardImage(item)).toEqual({
      src: item.marketThumb,
      fallbackSrc: item.imageUrl,
      alt: item.name,
      auditKey: item.name,
    });
    expect(inventoryCardShowsPlaceholder(item, new Set())).toBe(false);
  });

  it("accepts a mod with only DE art", () => {
    const item = makeItem({ marketThumb: null });
    expect(item.displayImageUrl).toBe(item.imageUrl);
    expect(inventoryCardImage(item).fallbackSrc).toBeNull();
    expect(inventoryCardShowsPlaceholder(item, new Set())).toBe(false);
  });

  it("accepts DE art as a fallback when the display image URL is null", () => {
    const item = { ...makeItem(), displayImageUrl: null };
    expect(inventoryCardImage(item).fallbackSrc).toBe(item.imageUrl);
    expect(inventoryCardShowsPlaceholder(item, new Set())).toBe(false);
  });

  it("flags a non-Forma item when both image URLs are null", () => {
    const item = makeItem({ marketThumb: null, imageUrl: null });
    expect(item.displayImageUrl).toBeNull();
    expect(inventoryCardShowsPlaceholder(item, new Set())).toBe(true);
  });

  it("accepts a Forma Blueprint without other art", () => {
    const item = makeItem({ name: "Forma Blueprint", marketThumb: null, imageUrl: null });
    expect(inventoryCardShowsPlaceholder(item, new Set())).toBe(false);
  });

  it("matches runtime failures by English name even with a localized label", () => {
    const item = makeItem({ displayName: "Beispiel" });
    expect(inventoryCardImage(item).alt).toBe("Beispiel");
    expect(inventoryCardShowsPlaceholder(item, new Set([item.name]))).toBe(true);
  });
});
