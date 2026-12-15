import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  offeringMarketItems,
  offeringValues,
  type OfferingPriceSource,
} from "../../../src/lib/syndicates/offeringValue.js";
import { startupPriceCacheReady, wfmItemsLoadAttempted } from "../../../src/lib/startupLoader.js";
import { __test__ as priceCacheTest, setCachedPrice } from "../../../src/lib/wfm/priceCache.js";
import { wfmItems } from "../../../src/stores/data.js";
import { offeringPriceSource } from "../../../src/stores/offeringPrices.js";
import { priceCacheRevision } from "../../../src/stores/pricing.js";

const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
const db = { [SERRATION]: { name: "Serration", category: "Mods", tradable: true } };
const catalog = {
  serration: { url_name: "serration", item_name: "Serration", gameRef: SERRATION, maxRank: 10 },
};
const offering = {
  itemType: SERRATION,
  storeItem: SERRATION.replace("/Lotus/", "/Lotus/StoreItems/"),
  name: "Serration",
  iconUrl: null,
  iconFallbackUrl: null,
  category: "mods" as const,
  standingCost: 25000,
  creditsCost: 0,
  requiredRank: null,
};

function valueOf(source: OfferingPriceSource) {
  // The Offerings re-run this on every source emission, with the catalog the store holds.
  const rows = offeringMarketItems([offering], db, get(wfmItems));
  return offeringValues([offering], rows, source).get(SERRATION);
}

function valueNow() {
  return valueOf(get(offeringPriceSource));
}

/** One subscription held across the updates, as a mounted view holds it. */
function watchValues() {
  const seen: Array<ReturnType<typeof valueNow>> = [];
  const stop = offeringPriceSource.subscribe((source) => seen.push(valueOf(source)));
  return { seen, latest: () => seen[seen.length - 1], stop };
}

describe("offering price source", () => {
  beforeEach(() => {
    priceCacheTest.clearPriceCache();
    startupPriceCacheReady.set(false);
    wfmItemsLoadAttempted.set(false);
    wfmItems.set({});
  });
  afterEach(() => {
    priceCacheTest.clearPriceCache();
    startupPriceCacheReady.set(false);
    wfmItemsLoadAttempted.set(false);
    wfmItems.set({});
  });

  it("is a placeholder until both the price cache and the catalog have loaded", () => {
    wfmItems.set(catalog);
    expect(valueNow()?.loading).toBe(true);
    startupPriceCacheReady.set(true);
    wfmItems.set({});
    expect(get(offeringPriceSource).loaded).toBe(false);
    wfmItems.set(catalog);
    expect(valueNow()).toEqual({ plat: null, perThousand: null, loading: false });
  });

  it("shows the value when the snapshot lands and when an entry updates", () => {
    wfmItems.set(catalog);
    startupPriceCacheReady.set(true);
    const { latest, stop } = watchValues();
    expect(latest()?.plat).toBeNull();

    // A bulk import fills the cache, then bumps the revision signal.
    setCachedPrice("serration:rank-v3:r0", 40);
    priceCacheRevision.update((value) => value + 1);
    expect(latest()?.plat).toBe(40);

    // A later update for the same entry shows up on the next bump.
    setCachedPrice("serration:rank-v3:r0", 55);
    priceCacheRevision.update((value) => value + 1);
    expect(latest()?.plat).toBe(55);
    stop();
  });

  it("settles to a dash when the first catalog load failed, and recovers when it arrives", () => {
    startupPriceCacheReady.set(true);
    const { latest, stop } = watchValues();

    // The catalog attempt is still out: no slug yet, so the row waits.
    expect(latest()).toEqual({ plat: null, perThousand: null, loading: true });

    // The attempt finished with nothing: the rows can only show a dash.
    wfmItemsLoadAttempted.set(true);
    expect(get(offeringPriceSource).loaded).toBe(true);
    expect(latest()).toEqual({ plat: null, perThousand: null, loading: false });

    // The retry brings the catalog in later, and a cached price then shows.
    setCachedPrice("serration:rank-v3:r0", 40);
    wfmItems.set(catalog);
    expect(latest()).toEqual({ plat: 40, perThousand: 1.6, loading: false });
    stop();
  });

  it("holds the placeholder until the price cache is ready even after a failed catalog", () => {
    wfmItemsLoadAttempted.set(true);
    expect(get(offeringPriceSource).loaded).toBe(false);
    startupPriceCacheReady.set(true);
    expect(get(offeringPriceSource).loaded).toBe(true);
  });

  it("ignores a max-rank price when rank 0 is not cached", () => {
    wfmItems.set(catalog);
    startupPriceCacheReady.set(true);
    setCachedPrice("serration:rank-v3:r10", 90);
    priceCacheRevision.update((value) => value + 1);
    expect(valueNow()).toEqual({ plat: null, perThousand: null, loading: false });
  });
});
