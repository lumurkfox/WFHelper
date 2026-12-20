import { describe, expect, it } from "vitest";

import { __test__ } from "../../services/wfmContracts";

function mustExtract(payload: unknown): ReturnType<typeof __test__.extractContracts> {
  const extracted = __test__.extractContracts(payload);
  if (!extracted.recognised) throw new Error("expected a recognised contracts envelope");
  return extracted;
}

describe("wfmContracts normalization", () => {
  it.each([
    { label: "total", body: { total: 7 } },
    { label: "total_count", body: { total_count: 7 } },
    { label: "totalCount", body: { totalCount: 7 } },
  ])("reads the account's auction total from $label", ({ body }) => {
    expect(__test__.extractContracts({ data: { contracts: [], ...body } }).total).toBe(7);
  });

  it("reports no total when the response carries none", () => {
    expect(__test__.extractContracts({ data: { contracts: [] } }).total).toBeNull();
  });

  it("normalizes v2 contracts payload rows and pagination", () => {
    const payload = {
      data: {
        page: 2,
        total_pages: 4,
        has_more: true,
        contracts: [
          {
            id: "65f6d1f9f8f87e16d88c7a11",
            platinum: 451,
            buyout_price: 800,
            starting_price: 450,
            quantity: 2,
            visible: true,
            created_at: "2026-03-04T10:00:00.000Z",
            updated_at: "2026-03-04T10:30:00.000Z",
            item: {
              id: "65f6d1f9f8f87e16d88c7b99",
              name: "visio-critatis",
              url_name: "riven_mod",
              weapon_url_name: "latron_prime",
              thumb: "items/images/en/thumbs/latron_prime_riven_mod.png",
              i18n: {
                en: {
                  item_name: "Latron Prime Riven Mod",
                },
              },
              attributes: [
                {
                  url_name: "critical_chance",
                  display_name: "Critical Chance",
                  value: 88.7,
                  positive: true,
                },
                {
                  url_name: "weapon_recoil",
                  value: -52.1,
                  is_positive: false,
                },
              ],
            },
          },
        ],
      },
    };

    const extracted = mustExtract(payload);
    expect(extracted.page).toBe(2);
    expect(extracted.totalPages).toBe(4);
    expect(extracted.hasMore).toBe(true);
    expect(extracted.rows).toHaveLength(1);

    const normalized = extracted.rows.map(__test__.normalizeContract).filter(Boolean);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toMatchObject({
      id: "65f6d1f9f8f87e16d88c7a11",
      itemName: "Latron Prime Riven Mod",
      itemId: "65f6d1f9f8f87e16d88c7b99",
      itemUrlName: "riven_mod",
      weaponUrlName: "latron_prime",
      rivenSuffix: "visio-critatis",
      platinum: 451,
      buyoutPlatinum: 800,
      startingPlatinum: 450,
      quantity: 2,
      visible: true,
      isDirectSell: false,
      listingUrl: "https://warframe.market/auction/65f6d1f9f8f87e16d88c7a11",
      stats: [
        {
          urlName: "critical_chance",
          label: "Critical Chance",
          value: 88.7,
          positive: true,
        },
        {
          urlName: "weapon_recoil",
          label: "Weapon Recoil",
          value: -52.1,
          positive: false,
        },
      ],
    });
    // Thumbs are rewritten to the WFHelper mirror (WFM challenge-gates /static/assets).
    expect(normalized[0]!.itemThumb).toBe(
      "https://assets.wfhelper.com/wfm/items/images/en/thumbs/latron_prime_riven_mod.png",
    );
    expect(normalized[0]!.listedAt).toBe("2026-03-04T10:00:00.000Z");
    expect(normalized[0]!.updatedAt).toBe("2026-03-04T10:30:00.000Z");
  });

  it("normalizes profile auctions shape with fallback page fields", () => {
    const payload = {
      payload: {
        auctions: [
          {
            _id: "65f6d1f9f8f87e16d88c7a22",
            price: "600",
            quantity: 1,
            visible: false,
            contract_type: "auction",
            item_url_name: "riven_mod",
            weapon_url_name: "boar_prime",
            weapon_name: "Boar Prime Riven",
            thumb: "https://warframe.market/static/assets/boar_prime_riven.png",
            attributes: [
              {
                name: "multishot",
                value: "120",
              },
            ],
          },
        ],
        current_page: 1,
        last_page: 3,
      },
    };

    const extracted = mustExtract(payload);
    expect(extracted.page).toBe(1);
    expect(extracted.totalPages).toBe(3);
    expect(extracted.hasMore).toBe(true);

    const normalized = extracted.rows.map(__test__.normalizeContract).filter(Boolean);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toMatchObject({
      id: "65f6d1f9f8f87e16d88c7a22",
      itemName: "Boar Prime Riven",
      sourceType: "auction",
      itemUrlName: "riven_mod",
      weaponUrlName: "boar_prime",
      platinum: 600,
      visible: false,
      isDirectSell: false,
      stats: [
        {
          urlName: "multishot",
          label: "Multishot",
          value: 120,
          positive: null,
        },
      ],
    });
  });

  it("reports an unknown payload shape as unrecognised, not as an empty list", () => {
    expect(__test__.extractContracts({ data: { unexpected: true } })).toEqual({
      rows: [],
      recognised: false,
      page: 1,
      total: null,
      totalPages: null,
      hasMore: false,
    });
    expect(__test__.extractContracts(null).recognised).toBe(false);
    expect(__test__.extractContracts("<html></html>").recognised).toBe(false);
  });

  it("reads a recognised empty collection as an empty, complete list", () => {
    expect(__test__.extractContracts({ payload: { auctions: [] } })).toEqual({
      rows: [],
      recognised: true,
      page: 1,
      total: null,
      totalPages: null,
      hasMore: false,
    });
    expect(__test__.extractContracts({ data: [] })).toMatchObject({ rows: [], hasMore: false });
  });

  it("marks a recognised empty list as recognised, unlike an unknown shape", () => {
    expect(__test__.extractContracts({ payload: { auctions: [] } }).recognised).toBe(true);
    expect(__test__.extractContracts({ data: { contracts: [] } }).recognised).toBe(true);
    expect(__test__.extractContracts([]).recognised).toBe(true);
    expect(__test__.extractContracts({ payload: {} }).recognised).toBe(false);
    expect(__test__.extractContracts(null).recognised).toBe(false);
  });

  it("tries the known auction endpoints before dead contract probes", () => {
    const candidates = __test__.endpointCandidates(1, 40);
    const resolved = candidates.slice(0, 2).map((candidate) => ({
      name: candidate.name,
      api: candidate.api,
      needsSlug: candidate.needsSlug,
      path: candidate.path("testuser"),
    }));
    expect(resolved).toEqual([
      {
        name: "v1_my_profile_auctions",
        api: "v1",
        needsSlug: false,
        path: "/profile/auctions?limit=40",
      },
      {
        name: "v1_profile_auctions",
        api: "v1",
        needsSlug: true,
        path: "/profile/testuser/auctions?limit=40",
      },
    ]);
  });

  it("disambiguates combined damage and fire rate labels for ranged and melee contracts", () => {
    const ranged = __test__.normalizeContract({
      id: "65f6d1f9f8f87e16d88c7a31",
      buyout_price: 50,
      item: {
        weapon_url_name: "zenith",
        attributes: [
          {
            url_name: "base_damage_/_melee_damage",
            display_name: "Base Damage / Melee Damage",
            value: 19,
            positive: true,
          },
          {
            url_name: "fire_rate_/_attack_speed",
            value: -5.5,
            positive: false,
          },
        ],
      },
    });
    expect(ranged?.stats.map((s) => s.label)).toEqual(["Damage", "Fire Rate"]);

    const melee = __test__.normalizeContract({
      id: "65f6d1f9f8f87e16d88c7a32",
      buyout_price: 90,
      item: {
        weapon_url_name: "kronen",
        attributes: [
          {
            url_name: "base_damage_/_melee_damage",
            display_name: "Base Damage / Melee Damage",
            value: 140,
            positive: true,
          },
          {
            url_name: "fire_rate_/_attack_speed",
            value: 45,
            positive: true,
          },
        ],
      },
    });
    expect(melee?.stats.map((s) => s.label)).toEqual(["Melee Damage", "Attack Speed"]);
  });
});
