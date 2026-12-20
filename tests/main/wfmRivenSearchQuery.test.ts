import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestWithClearanceInfo } from "../../services/wfmClient";
import { searchSimilarRivens, similarListingPool } from "../../services/wfmRivenSearch";

vi.mock("../../services/wfmClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/wfmClient")>();
  return { ...actual, request: vi.fn(), requestV2: vi.fn(), requestWithClearanceInfo: vi.fn() };
});

const requestMock = vi.mocked(requestWithClearanceInfo);

describe("searchSimilarRivens stat filters", () => {
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({ body: { payload: { auctions: [] } }, viaClearance: false });
  });

  // WFM keeps only the first repeated positive_stats/negative_stats key, so every
  // picked stat has to travel in one comma list or the rest are silently dropped.
  it("sends every picked stat in one comma list per polarity", async () => {
    await searchSimilarRivens("rubico", {
      positiveStats: ["critical_chance", "damage"],
      negativeStats: ["zoom"],
    });

    const path = String(requestMock.mock.calls[0]?.[1]);
    expect(path).toContain("positive_stats=critical_chance%2Cdamage");
    expect(path).toContain("negative_stats=zoom");
    expect(path.match(/positive_stats=/g)).toHaveLength(1);
    expect(path.match(/negative_stats=/g)).toHaveLength(1);
  });

  it("omits the stat keys when nothing is picked", async () => {
    await searchSimilarRivens("rubico-prime");

    const path = String(requestMock.mock.calls[0]?.[1]);
    expect(path).not.toContain("positive_stats");
    expect(path).not.toContain("negative_stats");
  });

  it("fans out across all three polarities when fullCoverage hits the 100-result cap", async () => {
    const capped = Array.from({ length: 100 }, (_, i) => ({
      id: `a-${i}`,
      owner: { ingame_name: "Seller", status: "ingame" },
      buyout_price: 100 + i,
      starting_price: null,
      is_direct_sell: true,
      item: {
        name: "riven",
        weapon_url_name: "larkspur",
        re_rolls: 0,
        attributes: [{ url_name: "critical_damage", value: 90, positive: true }],
      },
    }));
    requestMock.mockResolvedValue({ body: { payload: { auctions: capped } }, viaClearance: false });

    await searchSimilarRivens("larkspur", { limit: 2000, fullCoverage: true });

    // 1 initial price_asc + 3 polarities x 2 sort directions = 7 requests.
    expect(requestMock).toHaveBeenCalledTimes(7);
    const paths = requestMock.mock.calls.map((c) => String(c[1]));
    expect(
      paths.some((p) => p.includes("polarity=madurai") && p.includes("sort_by=price_desc")),
    ).toBe(true);
    expect(
      paths.some((p) => p.includes("polarity=naramon") && p.includes("sort_by=price_asc")),
    ).toBe(true);
    expect(
      paths.some((p) => p.includes("polarity=vazarin") && p.includes("sort_by=price_desc")),
    ).toBe(true);
  });

  it("keeps polarity, rivenName, weaponUrlName and disambiguates slash stats for ranged vs melee", async () => {
    requestMock.mockResolvedValueOnce({
      body: {
        payload: {
          auctions: [
            {
              id: "zenith-1",
              owner: { ingame_name: "GunSeller", status: "ingame" },
              buyout_price: 50,
              starting_price: null,
              is_direct_sell: true,
              item: {
                name: "visi-croni",
                weapon_url_name: "zenith",
                re_rolls: 0,
                mod_rank: 8,
                polarity: "Madurai",
                attributes: [
                  { url_name: "base_damage_/_melee_damage", value: 165, positive: true },
                  { url_name: "fire_rate_/_attack_speed", value: -35, positive: false },
                ],
              },
            },
          ],
        },
      },
      viaClearance: false,
    });
    requestMock.mockResolvedValueOnce({ body: { payload: { auctions: [] } }, viaClearance: false });

    const ranged = await searchSimilarRivens("zenith", { limit: 10 });
    expect(ranged.status).toBe("ok");
    if (ranged.status === "ok") {
      expect(ranged.listings[0]).toMatchObject({
        polarity: "madurai",
        rivenName: "visi-croni",
        weaponUrlName: "zenith",
        stats: [
          { urlName: "base_damage_/_melee_damage", name: "Damage", value: 165, positive: true },
          { urlName: "fire_rate_/_attack_speed", name: "Fire Rate", value: -35, positive: false },
        ],
      });
    }

    requestMock.mockResolvedValueOnce({
      body: {
        payload: {
          auctions: [
            {
              id: "kronen-1",
              owner: { ingame_name: "BladeSeller", status: "ingame" },
              buyout_price: 80,
              starting_price: null,
              is_direct_sell: true,
              item: {
                name: "locti-croni",
                weapon_url_name: "kronen",
                re_rolls: 2,
                mod_rank: 8,
                polarity: "naramon",
                attributes: [
                  { url_name: "base_damage_/_melee_damage", value: 150, positive: true },
                  { url_name: "fire_rate_/_attack_speed", value: 50, positive: true },
                ],
              },
            },
          ],
        },
      },
      viaClearance: false,
    });
    requestMock.mockResolvedValueOnce({ body: { payload: { auctions: [] } }, viaClearance: false });

    const melee = await searchSimilarRivens("kronen", { limit: 10 });
    expect(melee.status).toBe("ok");
    if (melee.status === "ok") {
      expect(melee.listings[0]).toMatchObject({
        polarity: "naramon",
        rivenName: "locti-croni",
        weaponUrlName: "kronen",
        stats: [
          {
            urlName: "base_damage_/_melee_damage",
            name: "Melee Damage",
            value: 150,
            positive: true,
          },
          {
            urlName: "fire_rate_/_attack_speed",
            name: "Attack Speed",
            value: 50,
            positive: true,
          },
        ],
      });
    }
  });
});

describe("similarListingPool", () => {
  const listing = (id: number, isDirectSell: boolean) => ({
    id: String(id),
    seller: "Fixture",
    sellerStatus: null,
    platinum: id,
    stats: [],
    rerolls: 0,
    startingPrice: isDirectSell ? null : id,
    buyoutPrice: isDirectSell ? id : null,
    isDirectSell,
  });

  it("keeps the cheapest listings and tops up direct sales hidden behind auctions", () => {
    // Cheap bidding auctions first, as price_asc returns them.
    const all = [
      ...Array.from({ length: 30 }, (_, i) => listing(i, i % 10 === 0)),
      ...Array.from({ length: 40 }, (_, i) => listing(100 + i, true)),
    ];
    const pool = similarListingPool(all, 30);

    expect(pool.slice(0, 30)).toEqual(all.slice(0, 30));
    expect(pool.filter((entry) => entry.isDirectSell)).toHaveLength(30);
    expect(pool).toHaveLength(57);
  });

  it("tops up with the cheapest direct sales even when the tail is in descending order", () => {
    // The search appends its price_desc page after price_asc without re-sorting.
    const all = [
      ...Array.from({ length: 30 }, (_, i) => listing(i, i !== 0)),
      listing(1000, true),
      listing(999, true),
    ];
    const pool = similarListingPool(all, 30);

    expect(pool.map((entry) => entry.platinum).slice(30)).toEqual([999]);
  });
});
