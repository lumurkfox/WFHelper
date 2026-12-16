import { beforeEach, describe, expect, it, vi } from "vitest";

const source = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("../../services/bundledGameData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/bundledGameData")>()),
  readWfcdItems: () => source.rows,
}));

import { ITEM_DB_UPDATED, RELIC_DB_UPDATED } from "../../config/shared/ipcChannels";
import * as itemDb from "../../services/itemDatabase";
import { createRelicRefresh } from "../../services/relicRefresh";

const ORIGIN_CELL = "/Lotus/Types/Items/MiscItems/OrokinCell";
const ALPHA = "/Lotus/Weapons/Tenno/Rifle/AlphaPrime";
const ALPHA_BARREL = "/Lotus/Types/Recipes/Weapons/WeaponParts/AlphaPrimeBarrel";

interface Reward {
  name: string;
  uniqueName: string | null;
  vaulted: boolean;
}

function reward(uniqueName: string, vaulted: boolean): Reward {
  return { name: uniqueName.split("/").pop() ?? "", uniqueName, vaulted };
}

function harness(overrides: Partial<Parameters<typeof createRelicRefresh<Reward>>[0]> = {}) {
  const events: string[] = [];
  const deps = {
    getRelicRewardItems: vi.fn((): Reward[] => []),
    setRelicItems: vi.fn(),
    applyRelicRewardVaulting: vi.fn((): boolean => false),
    onRelicDatabaseChanged: vi.fn(() => void events.push("overlay")),
    broadcast: vi.fn((channel: string) => void events.push(channel)),
    logError: vi.fn(),
    ...overrides,
  };
  return { deps, events, refresh: createRelicRefresh<Reward>(deps) };
}

describe("relicRefresh coordinator", () => {
  it("applies a changed reward set and sends one item refetch after a relic update", () => {
    const rewards = [reward(ALPHA_BARREL, true)];
    const { deps, events, refresh } = harness({
      getRelicRewardItems: vi.fn(() => rewards),
      applyRelicRewardVaulting: vi.fn(() => true),
    });

    refresh.onRelicDataUpdated();

    expect(deps.setRelicItems).toHaveBeenCalledWith(rewards);
    expect(deps.applyRelicRewardVaulting).toHaveBeenCalledWith(rewards);
    expect(events).toEqual(["overlay", RELIC_DB_UPDATED, ITEM_DB_UPDATED]);
  });

  it("sends no item refetch for identical data, but still tells relic listeners", () => {
    const { deps, events, refresh } = harness();

    refresh.onRelicDataUpdated();

    expect(deps.applyRelicRewardVaulting).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["overlay", RELIC_DB_UPDATED]);
  });

  it("logs a reward source failure, applies nothing and sends no item refetch", () => {
    const { deps, events, refresh } = harness({
      getRelicRewardItems: vi.fn(() => {
        throw new Error("relic db unreadable");
      }),
    });

    refresh.onRelicDataUpdated();

    expect(deps.logError).toHaveBeenCalledWith(
      "[RewardScanner] Failed to load relic items:",
      "relic db unreadable",
    );
    expect(deps.setRelicItems).not.toHaveBeenCalled();
    expect(deps.applyRelicRewardVaulting).not.toHaveBeenCalled();
    expect(events).toEqual(["overlay", RELIC_DB_UPDATED]);
  });

  it("logs a failure from the apply step the same way", () => {
    const { deps, events, refresh } = harness({
      applyRelicRewardVaulting: vi.fn(() => {
        throw new Error("apply failed");
      }),
    });

    refresh.onRelicDataUpdated();

    expect(deps.logError).toHaveBeenCalledWith(
      "[RewardScanner] Failed to load relic items:",
      "apply failed",
    );
    expect(events).not.toContain(ITEM_DB_UPDATED);
  });

  it("sends exactly one item refetch on rebuild, changed or not", () => {
    for (const changed of [true, false]) {
      const { events, refresh } = harness({ applyRelicRewardVaulting: vi.fn(() => changed) });

      refresh.onGameDataRebuilt();

      expect(events.filter((event) => event === ITEM_DB_UPDATED)).toHaveLength(1);
      expect(events).toEqual(["overlay", RELIC_DB_UPDATED, ITEM_DB_UPDATED]);
    }
  });

  it("still sends the rebuild refetch after a reward source failure", () => {
    const { events, refresh } = harness({
      getRelicRewardItems: vi.fn(() => {
        throw new Error("boom");
      }),
    });

    refresh.onGameDataRebuilt();

    expect(events).toEqual(["overlay", RELIC_DB_UPDATED, ITEM_DB_UPDATED]);
  });

  it("at startup applies the rewards and refetches items only when they moved", () => {
    const moved = harness({ applyRelicRewardVaulting: vi.fn(() => true) });
    moved.refresh.syncAtStartup();
    expect(moved.deps.setRelicItems).toHaveBeenCalledTimes(1);
    expect(moved.events).toEqual([ITEM_DB_UPDATED]);

    const same = harness();
    same.refresh.syncAtStartup();
    expect(same.deps.applyRelicRewardVaulting).toHaveBeenCalledTimes(1);
    expect(same.events).toEqual([]);
  });
});

describe("relicRefresh with the real item database", () => {
  beforeEach(() => {
    source.rows = [
      {
        uniqueName: ALPHA,
        name: "Alpha Prime",
        category: "Primary",
        type: "Rifle",
        vaulted: false,
        masterable: true,
        components: [
          { uniqueName: ALPHA_BARREL, itemCount: 1 },
          { uniqueName: ORIGIN_CELL, itemCount: 1 },
        ],
      },
    ];
    itemDb.buildDatabase();
  });

  it("changes the lookup through the coordinator and refetches only once per change", () => {
    let rewards = [reward(ALPHA_BARREL, true)];
    const { events, refresh } = harness({
      getRelicRewardItems: () => rewards,
      applyRelicRewardVaulting: (items) => itemDb.applyRelicRewardVaulting(items),
    });
    expect(itemDb.getRendererLookup()[ALPHA]?.vaulted).toBe(false);

    refresh.onRelicDataUpdated();
    expect(itemDb.getRendererLookup()[ALPHA]?.vaulted).toBe(true);
    expect(itemDb.getRendererLookup()[ALPHA_BARREL]?.vaulted).toBe(true);
    expect(events.filter((event) => event === ITEM_DB_UPDATED)).toHaveLength(1);

    refresh.onRelicDataUpdated();
    expect(events.filter((event) => event === ITEM_DB_UPDATED)).toHaveLength(1);

    rewards = [];
    refresh.onRelicDataUpdated();
    expect(itemDb.getRendererLookup()[ALPHA]?.vaulted).toBe(false);
    expect(events.filter((event) => event === ITEM_DB_UPDATED)).toHaveLength(2);
  });
});
