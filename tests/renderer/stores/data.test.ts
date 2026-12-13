import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { filterOfferings, isOwned, tradeInRows } from "../../../src/lib/syndicates/detail.js";
import type { FoundryData, ItemDbEntry, RawInventoryData } from "../../../src/types/inventory.js";

const parseFoundryMock = vi.hoisted(() => vi.fn<() => FoundryData>());
const parseInventoryMock = vi.hoisted(() => vi.fn(() => []));

vi.mock("../../../src/lib/inventory.js", () => ({
  parseInventory: parseInventoryMock,
}));

vi.mock("../../../src/lib/inventory/foundryResources.js", () => ({
  parseFoundry: parseFoundryMock,
}));

describe("foundryData", () => {
  beforeEach(() => {
    vi.resetModules();
    parseFoundryMock.mockReset();
    parseInventoryMock.mockClear();
  });

  it("does not parse Foundry data until a consumer subscribes", async () => {
    const foundryResult: FoundryData = { building: [], recipes: [] };
    parseFoundryMock.mockReturnValue(foundryResult);

    const stores = await import("../../../src/stores/data.js");
    const inventory: RawInventoryData = {
      Recipes: [{ ItemType: "/Lotus/Recipes/TestBlueprint", ItemCount: 1 }],
    };
    const db: Record<string, ItemDbEntry> = {
      "/Lotus/Recipes/TestBlueprint": { name: "Test Blueprint" },
    };

    stores.inventoryData.set(inventory);
    stores.itemDb.set(db);

    expect(parseFoundryMock).not.toHaveBeenCalled();

    const unsubscribe = stores.foundryData.subscribe(() => {});

    expect(parseFoundryMock).toHaveBeenCalledTimes(1);
    expect(get(stores.foundryData)).toBe(foundryResult);

    unsubscribe();

    const unsubscribeAgain = stores.foundryData.subscribe(() => {});

    expect(parseFoundryMock).toHaveBeenCalledTimes(1);

    unsubscribeAgain();
  });
});

describe("hideFoundryClaims", () => {
  const BLUEPRINT = "/Lotus/Types/Recipes/WarframeRecipes/HildrynPrimeBlueprint";

  beforeEach(() => {
    vi.resetModules();
    parseInventoryMock.mockClear();
  });

  async function parsedRecipes(hide: boolean, reusable = false): Promise<unknown> {
    const stores = await import("../../../src/stores/data.js");
    const prefs = await import("../../../src/stores/preferences.js");
    prefs.hideFoundryClaims.set(hide);
    stores.inventoryData.set({
      Recipes: [{ ItemType: BLUEPRINT, ItemCount: 1 }],
      PendingRecipes: [{ ItemType: BLUEPRINT }],
    });
    stores.itemDb.set({
      [BLUEPRINT]: {
        name: "Hildryn Prime Blueprint",
        ...(reusable ? { reusableBlueprint: true } : {}),
      },
    });

    const unsubscribe = stores.parsedItems.subscribe(() => {});
    unsubscribe();
    const calls = parseInventoryMock.mock.calls as unknown[][];
    return calls[calls.length - 1][0];
  }

  it("strips the foundry copy before parsing when enabled", async () => {
    expect((await parsedRecipes(true)) as { Recipes: unknown[] }).toMatchObject({ Recipes: [] });
  });

  it("leaves the raw counts alone when disabled", async () => {
    expect((await parsedRecipes(false)) as { Recipes: unknown[] }).toMatchObject({
      Recipes: [{ ItemType: BLUEPRINT, ItemCount: 1 }],
    });
  });

  it("keeps a reusable blueprint the item db flags, even while it builds", async () => {
    expect((await parsedRecipes(true, true)) as { Recipes: unknown[] }).toMatchObject({
      Recipes: [{ ItemType: BLUEPRINT, ItemCount: 1 }],
    });
  });

  it("uses the same foundry-adjusted blueprint ownership for syndicate details", async () => {
    const stores = await import("../../../src/stores/data.js");
    const { hideFoundryClaims } = await import("../../../src/stores/preferences.js");
    const inventory: RawInventoryData = {
      Recipes: [{ ItemType: BLUEPRINT, ItemCount: 1 }],
      PendingRecipes: [{ ItemType: BLUEPRINT }],
    };
    const offering = {
      itemType: BLUEPRINT,
      storeItem: BLUEPRINT,
      name: "Hildryn Prime Blueprint",
      category: "blueprints",
      iconUrl: null,
      iconFallbackUrl: null,
      requiredRank: null,
      standingCost: 100,
      creditsCost: 0,
    } as const;
    const tradeIn = { ...offering, standing: 100 };
    stores.inventoryData.set(inventory);

    const visibleOfferings = (inv: RawInventoryData | null) =>
      filterOfferings([offering], {
        query: "",
        rank: "all",
        type: "all",
        hideOwned: true,
        isOwned: (item) => isOwned(inv, item),
      });

    hideFoundryClaims.set(true);
    const filtered = get(stores.usableInventory);
    expect(isOwned(filtered, offering)).toBe(false);
    expect(visibleOfferings(filtered)).toEqual([offering]);
    expect(tradeInRows([tradeIn], filtered)[0]).toMatchObject({ owned: 0, worth: 0 });
    expect(get(stores.componentOwnership).get(BLUEPRINT) ?? 0).toBe(0);

    hideFoundryClaims.set(false);
    const unfiltered = get(stores.usableInventory);
    expect(unfiltered).toBe(inventory);
    expect(isOwned(unfiltered, offering)).toBe(true);
    expect(visibleOfferings(unfiltered)).toEqual([]);
    expect(tradeInRows([tradeIn], unfiltered)[0]).toMatchObject({ owned: 1, worth: 100 });
    expect(get(stores.componentOwnership).get(BLUEPRINT)).toBe(1);
  });
});
