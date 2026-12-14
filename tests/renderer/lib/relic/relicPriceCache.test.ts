import { describe, expect, it, vi } from "vitest";

import {
  cancelWarmup,
  configureRelicRuntimeCacheFingerprint,
  dropStaleGroupSnapshots,
  getCachedEv,
  getCachedGoldPlat,
  warmupRelicEvs,
} from "../../../../src/lib/relic/relicPriceCache.js";
import { importCache } from "../../../../src/lib/wfm/priceCache.js";
import { WFM_PRICE_BASIS } from "../../../../config/shared/wfmStats.js";
import { fetchPriceBySlug } from "../../../../src/lib/wfm/wfmPrice.js";
import type { RelicDatabase, RelicGroup } from "../../../../src/types/relics.js";

vi.mock("../../../../src/lib/wfm/wfmPrice.js", () => ({
  fetchPriceBySlug: vi.fn(),
  onPriceCacheUpdate: vi.fn(),
}));

describe("relic EV cache fingerprint", () => {
  it("recomputes EV when drop chances change for the same reward slugs", async () => {
    vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => ({
      status: "ok",
      slug: slug ?? null,
      median: slug === "part_a" ? 10 : 100,
    }));
    const group: RelicGroup = {
      key: "Lith A1",
      name: "Lith A1",
      tier: "Lith",
      code: "A1",
      imageUrl: null,
      qualities: {
        intact: {
          uniqueName: "/fixture/LithA1",
          rewards: [
            { name: "Part A", urlName: "part_a", chance: 50, rarity: "Common", ducats: 15 },
            { name: "Part B", urlName: "part_b", chance: 50, rarity: "Rare", ducats: 100 },
          ],
        },
      },
    };
    const db: RelicDatabase = { groups: { [group.key]: group }, byUniqueName: {} };
    configureRelicRuntimeCacheFingerprint(db);
    await warmupRelicEvs([group], () => {});
    expect(getCachedEv(group.key, 1, "intact")).toBe(55);

    const rewards = group.qualities.intact!.rewards;
    rewards[0].chance = 90;
    rewards[1].chance = 10;
    configureRelicRuntimeCacheFingerprint(db);
    await warmupRelicEvs([group], () => {});
    expect(getCachedEv(group.key, 1, "intact")).toBe(19);
    expect(getCachedEv(group.key, 4, "intact")).toBeCloseTo(40.951, 6);
    expect(fetchPriceBySlug).toHaveBeenCalledTimes(4);

    rewards.reverse();
    configureRelicRuntimeCacheFingerprint(db);
    await warmupRelicEvs([group], () => {});
    expect(getCachedEv(group.key, 1, "intact")).toBe(19);
    expect(fetchPriceBySlug).toHaveBeenCalledTimes(4);
  });
});

describe("gold part price", () => {
  function goldGroup(key: string): RelicGroup {
    return {
      key,
      name: key,
      tier: "Meso",
      code: key.slice(-2),
      imageUrl: null,
      qualities: {
        intact: {
          uniqueName: `/fixture/${key}`,
          rewards: [
            { name: "Common", urlName: `${key}_common`, chance: 76, rarity: "Common", ducats: 15 },
            { name: "Gold", urlName: `${key}_gold`, chance: 24, rarity: "Rare", ducats: 100 },
          ],
        },
      },
    };
  }

  it("reads the rare reward's price, not the relic's value", async () => {
    const group = goldGroup("Meso G1");
    vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => ({
      status: "ok",
      slug: slug ?? null,
      median: slug === "Meso G1_gold" ? 70 : 10,
    }));
    await warmupRelicEvs([group], () => {});
    expect(getCachedGoldPlat(group.key)).toBe(70);
    expect(getCachedGoldPlat("Meso missing")).toBeNull();
  });

  it("picks up a price the startup snapshot imports after the planner warmed", async () => {
    const group = goldGroup("Meso G2");
    const prices = new Map<string, number>([["Meso G2_common", 10]]);
    vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => {
      const median = slug ? prices.get(slug) : undefined;
      return median == null
        ? { status: "no_data", slug: slug ?? null, median: null }
        : { status: "ok", slug: slug ?? null, median };
    });
    await warmupRelicEvs([group], () => {});
    expect(getCachedGoldPlat(group.key)).toBeNull();
    expect(getCachedEv(group.key, 1, "intact")).toBeCloseTo(7.6, 6);

    // The bulk import fills the price cache without a per-slug update event.
    importCache({
      "Meso G2_gold": {
        status: "ok",
        median: 80,
        timestamp: Date.now(),
        priceBasis: WFM_PRICE_BASIS,
      },
    });
    prices.set("Meso G2_gold", 80);
    dropStaleGroupSnapshots([group]);
    await warmupRelicEvs([group], () => {});
    expect(getCachedGoldPlat(group.key)).toBe(80);
    expect(getCachedEv(group.key, 1, "intact")).toBeCloseTo(26.8, 6);
  });

  it("finds the gold part in another grade when one grade lacks its market link", async () => {
    const group = goldGroup("Meso G3");
    const intact = group.qualities.intact!;
    group.qualities.radiant = {
      uniqueName: "/fixture/Meso G3 radiant",
      rewards: intact.rewards.map((reward) => ({ ...reward })),
    };
    intact.rewards[1] = { ...intact.rewards[1], urlName: null };
    vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => ({
      status: "ok",
      slug: slug ?? null,
      median: slug === "Meso G3_gold" ? 55 : 10,
    }));
    await warmupRelicEvs([group], () => {});
    expect(getCachedGoldPlat(group.key)).toBe(55);
  });

  it("ends a running pass whose unpriced relic gets its first price mid-pass", async () => {
    const group = goldGroup("Meso G4");
    const prices = new Map<string, number>();
    vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => {
      const median = slug ? prices.get(slug) : undefined;
      return median == null
        ? { status: "no_data", slug: slug ?? null, median: null }
        : { status: "ok", slug: slug ?? null, median };
    });
    let imported = false;
    const onBatchDone = () => {
      if (imported) return;
      imported = true;
      // The startup snapshot lands between batches; nothing drops the snapshot.
      importCache({
        "Meso G4_gold": {
          status: "ok",
          median: 30,
          timestamp: Date.now(),
          priceBasis: WFM_PRICE_BASIS,
        },
      });
      prices.set("Meso G4_gold", 30);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race([
        warmupRelicEvs([group], onBatchDone).then(() => "done"),
        new Promise((resolve) => (timer = setTimeout(() => resolve("stuck"), 2_000))),
      ]);
      expect(outcome).toBe("done");
      expect(getCachedGoldPlat(group.key)).toBe(30);
      expect(getCachedEv(group.key, 1, "intact")).toBeCloseTo(7.2, 6);
    } finally {
      clearTimeout(timer);
      cancelWarmup();
    }
  });
});
