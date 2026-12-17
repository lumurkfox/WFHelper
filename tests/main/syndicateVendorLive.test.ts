import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { nextRotationAt } from "../../config/shared/syndicateVendorRotation";
import type { SyndicateVendor } from "../../config/shared/syndicateWikiTypes";
import { buildDatabase } from "../../services/itemDatabase";
import { getSyndicateWiki, withLiveStock } from "../../services/syndicateWiki";
import {
  LIVE_VENDOR_MANIFESTS,
  refreshLiveVendors,
  resetLiveVendorsForTest,
  type LiveVendorStock,
} from "../../services/vendorLive";

const [YONTA, LOID, BIRD] = LIVE_VENDOR_MANIFESTS;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-17T10:00:00Z");
const TASK = "/Lotus/Types/StoreItems/Packages/Tasks/Zariman/AchimedeanTask";
const DECO = "/Lotus/StoreItems/Types/Items/ShipDecos/EntratiLabs/ORKxLab";
const SHARD = "/Lotus/StoreItems/Types/Gameplay/NarmerSorties/ArchonCrystal";

beforeAll(() => buildDatabase());
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  resetLiveVendorsForTest();
});
afterEach(() => vi.useRealTimers());

function vendor(id: string) {
  return getSyndicateWiki().vendors.find((v) => v.id === id)!;
}

function group(v: SyndicateVendor, id: string) {
  return v.groups.find((g) => g.id === id)!;
}

function live(offers: [string, number | null][], expiryMs: number | null = null): LiveVendorStock {
  return {
    typeName: "",
    expiryMs,
    offers: offers.map(([storeItem, expiry]) => ({ storeItem, expiryMs: expiry })),
    fetchedAt: NOW,
  };
}

describe("withLiveStock", () => {
  it("anchors Yonta's commissions on DE's expiry and marks the offers on sale", () => {
    const end = NOW + 3 * HOUR;
    const result = withLiveStock(vendor(YONTA), live([[TASK + "A", end]]), NOW);
    const commissions = group(result, "commissions");
    expect(result.live).toBe(true);
    expect(commissions.cadence).toEqual({
      kind: "rotating",
      periodHours: 8,
      anchor: new Date(end - 8 * HOUR).toISOString(),
    });
    expect(nextRotationAt(commissions.cadence, NOW)).toBe(end);
    expect(nextRotationAt(commissions.cadence, end + 1)).toBe(end + 8 * HOUR);
    expect(commissions.live).toEqual({
      until: new Date(end).toISOString(),
      storeItems: [TASK + "A"],
    });
  });

  it("matches offers written with the other store wrapper", () => {
    const end = NOW + HOUR;
    const other = "/Lotus/StoreItems/Types/Packages/Tasks/Zariman/AchimedeanTaskB";
    const commissions = group(
      withLiveStock(vendor(YONTA), live([[other, end]]), NOW),
      "commissions",
    );
    expect(commissions.live?.storeItems).toEqual([TASK + "B"]);
  });

  it("times a single-schedule vendor from the vendor expiry alone", () => {
    const end = NOW + 5 * HOUR;
    const result = withLiveStock(vendor(LOID), live([], end), NOW);
    const commissions = group(result, "commissions");
    expect(commissions.cadence).toMatchObject({ anchor: new Date(end - 8 * HOUR).toISOString() });
    expect(commissions.live).toBeUndefined();
    expect(result.live).toBe(false);
  });

  it("times Bird 3's decor from its offers and leaves the weekly shard anchor alone", () => {
    const bundled = vendor(BIRD);
    const decorEnd = NOW + 20 * HOUR;
    const result = withLiveStock(
      bundled,
      live(
        [
          [DECO + "ChairA", decorEnd],
          [DECO + "Stool", decorEnd],
          [SHARD + "Amar", NOW + 100 * HOUR],
        ],
        decorEnd,
      ),
      NOW,
    );
    const decor = group(result, "decor");
    expect(decor.cadence).toMatchObject({ anchor: new Date(decorEnd - 24 * HOUR).toISOString() });
    expect(decor.live?.storeItems).toEqual([DECO + "ChairA", DECO + "Stool"]);
    const shards = group(result, "shards");
    expect(shards.cadence).toEqual(group(bundled, "shards").cadence);
    expect(shards.live?.storeItems).toEqual([SHARD + "Amar"]);
  });

  it("ignores the vendor expiry when a vendor has several schedules", () => {
    const bundled = vendor(BIRD);
    const result = withLiveStock(bundled, live([], NOW + 2 * HOUR), NOW);
    expect(result).toEqual({ ...bundled, live: false });
  });

  it("keeps the bundled cadence for implausible expiries", () => {
    const bundled = vendor(YONTA);
    for (const end of [NOW - HOUR, NOW + 30 * HOUR, null]) {
      const result = withLiveStock(bundled, live([[TASK + "A", end]], end), NOW);
      expect(group(result, "commissions")).toEqual(group(bundled, "commissions"));
      expect(result.live).toBe(false);
    }
  });

  it("keeps the countdown but drops the stock once the rotation has passed", () => {
    const end = NOW + HOUR;
    const result = withLiveStock(vendor(YONTA), live([[TASK + "A", end]]), end + 1);
    const commissions = group(result, "commissions");
    expect(commissions.cadence).toMatchObject({ anchor: new Date(end - 8 * HOUR).toISOString() });
    expect(commissions.live).toBeUndefined();
    expect(result.live).toBe(false);
  });
});

describe("getSyndicateWiki with live vendors", () => {
  it("keeps today's untimed lists when DE refuses the request", async () => {
    const before = getSyndicateWiki();
    await refreshLiveVendors("?accountId=a&nonce=1", "api.warframe.com", async () => ({
      statusCode: 500,
      body: Buffer.from(""),
    }));
    const after = getSyndicateWiki();
    expect(after).toEqual(before);
    expect(group(vendor(YONTA), "commissions").cadence).toMatchObject({ anchor: null });
    expect(after.vendors.every((v) => !v.live)).toBe(true);
  });

  it("applies a successful answer to the matching vendor only", async () => {
    const end = NOW + 2 * HOUR;
    await refreshLiveVendors("?accountId=a&nonce=1", "api.warframe.com", async (url) => {
      const manifest = decodeURIComponent(url.split("vendor=")[1]);
      const items = manifest === YONTA ? [{ StoreItem: TASK + "C", Expiry: { $date: end } }] : [];
      return {
        statusCode: 200,
        body: Buffer.from(
          JSON.stringify({ VendorInfo: { TypeName: manifest, ItemManifest: items } }),
        ),
      };
    });
    const yonta = vendor(YONTA);
    expect(yonta.live).toBe(true);
    expect(group(yonta, "commissions").live?.storeItems).toEqual([TASK + "C"]);
    expect(vendor(LOID).live).toBe(false);
    expect(group(vendor(LOID), "commissions").cadence).toMatchObject({ anchor: null });
  });
});
