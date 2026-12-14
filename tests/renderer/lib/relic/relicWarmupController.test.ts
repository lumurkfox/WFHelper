import { beforeEach, describe, expect, it, vi } from "vitest";

import { WFM_PRICE_BASIS } from "../../../../config/shared/wfmStats.js";
import { createRelicWarmupController } from "../../../../src/lib/relic/relicWarmupController.js";
import { getCachedGoldPlat, warmupRelicEvs } from "../../../../src/lib/relic/relicPriceCache.js";
import { importCache } from "../../../../src/lib/wfm/priceCache.js";
import { fetchPriceBySlug } from "../../../../src/lib/wfm/wfmPrice.js";
import type { RelicDatabase, RelicGroup } from "../../../../src/types/relics.js";

vi.mock("../../../../src/lib/wfm/wfmPrice.js", () => ({
  fetchPriceBySlug: vi.fn(),
  onPriceCacheUpdate: vi.fn(),
}));

const prices = new Map<string, number>();
const hanging = new Map<string, () => void>();

function goldGroup(key: string): RelicGroup {
  return {
    key,
    name: key,
    tier: "Neo",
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

function database(groups: RelicGroup[]): RelicDatabase {
  return { groups: Object.fromEntries(groups.map((g) => [g.key, g])), byUniqueName: {} };
}

/** The startup snapshot: fills the price cache with no per-slug update event. */
function importSnapshot(entries: Record<string, number>): void {
  const now = Date.now();
  importCache(
    Object.fromEntries(
      Object.entries(entries).map(([slug, median]) => [
        slug,
        { status: "ok", median, timestamp: now, priceBasis: WFM_PRICE_BASIS },
      ]),
    ),
  );
  for (const [slug, median] of Object.entries(entries)) prices.set(slug, median);
}

beforeEach(() => {
  vi.mocked(fetchPriceBySlug).mockImplementation(async (slug) => {
    const key = slug ?? "";
    const release = hanging.get(key);
    if (release) await new Promise<void>((resolve) => hanging.set(key, resolve));
    const median = prices.get(key);
    return median == null
      ? { status: "no_data", slug: slug ?? null, median: null }
      : { status: "ok", slug: slug ?? null, median };
  });
});

describe("relic warmup after a bulk price import", () => {
  it("rebuilds hidden relics too, so widening the filter shows their gold part", async () => {
    const shown = goldGroup("Neo S1");
    const hidden = goldGroup("Neo H1");
    prices.set("Neo S1_common", 5);
    prices.set("Neo H1_common", 5);
    await warmupRelicEvs([shown, hidden], () => {});
    expect(getCachedGoldPlat(hidden.key)).toBeNull();

    const controller = createRelicWarmupController(() => {});
    controller.updateContext({
      db: database([shown, hidden]),
      visibleGroups: [shown],
      ownedCounts: {},
    });
    importSnapshot({ "Neo S1_gold": 40, "Neo H1_gold": 60 });
    controller.scheduleEvRefreshFromPriceUpdate();
    await vi.waitFor(
      () => {
        expect(getCachedGoldPlat(shown.key)).toBe(40);
        expect(getCachedGoldPlat(hidden.key)).toBe(60);
      },
      { timeout: 3_000 },
    );
    controller.destroy();
  });

  it("waits for a running warmup instead of dropping values nothing rebuilds", async () => {
    const owned = goldGroup("Neo O1");
    const busy = goldGroup("Neo B1");
    prices.set("Neo O1_common", 5);
    await warmupRelicEvs([owned], () => {});
    expect(getCachedGoldPlat(owned.key)).toBeNull();

    // Another pass is still fetching for an unrelated relic.
    hanging.set("Neo B1_common", () => {});
    const running = warmupRelicEvs([busy], () => {});
    await Promise.resolve();

    const controller = createRelicWarmupController(() => {});
    controller.updateContext({
      db: database([owned, busy]),
      visibleGroups: [owned],
      ownedCounts: {},
    });
    importSnapshot({ "Neo O1_gold": 70 });
    controller.scheduleEvRefreshFromPriceUpdate();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(getCachedGoldPlat(owned.key)).toBeNull();

    hanging.get("Neo B1_common")?.();
    hanging.delete("Neo B1_common");
    await running;
    await vi.waitFor(() => expect(getCachedGoldPlat(owned.key)).toBe(70), { timeout: 3_000 });
    controller.destroy();
  });
});
