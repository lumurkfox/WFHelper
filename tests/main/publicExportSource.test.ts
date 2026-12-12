import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-public-export-"));
const cachePath = path.join(tempDir, "public-export-cache.json");

vi.mock("electron", () => ({
  app: { getPath: () => tempDir },
}));

const INDEX_URL = "https://content.warframe.com/PublicExport/index_en.txt.lzma";
const MANIFEST_BASE = "https://content.warframe.com/PublicExport/Manifest/";

const SUIT = "/Lotus/Powersuits/Test/TestSuit";
const SUIT_TEXTURE = "/Lotus/Interface/Icons/Test/TestSuit.png!00_abc";
const NEW_MOD = "/Lotus/Upgrades/Mods/Pistol/Event/Nightwave/TestOnlyAugmentMod";
const NEW_MOD_TEXTURE = "/Lotus/Interface/Cards/Images/Nightwave/TestOnlyAugmentMod.jpg!00_def";
// Really in the bundled package, so the overlay must not carry a copy of it.
const BUNDLED_MOD = "/Lotus/Upgrades/Mods/Warframe/AvatarSlideBoostMod";
const NEW_RELIC = "/Lotus/Types/Game/Projections/TestVoidProjectionA";
// In the bundled export but only by reward-manifest reference, and absent from WFCD.
const PEP_ONLY_RELIC = "/Lotus/Types/Game/Projections/T4VoidProjectionCitrinePrimeCBronze";
// In the bundled export and in WFCD, so the overlay has no use for DE's copy.
const WFCD_RELIC = "/Lotus/Types/Game/Projections/T5VoidProjectionImmortalDSilver";
// DE rows with a malformed reward (no rarity, no name, bad count) cannot be trusted whole.
const BROKEN_RELICS = {
  noRarity: "/Lotus/Types/Game/Projections/TestVoidProjectionNoRarityBronze",
  noName: "/Lotus/Types/Game/Projections/TestVoidProjectionNoNameBronze",
  badCount: "/Lotus/Types/Game/Projections/TestVoidProjectionBadCountBronze",
  hole: "/Lotus/Types/Game/Projections/TestVoidProjectionHoleBronze",
};
const FORMA = "/Lotus/StoreItems/Types/Recipes/Components/FormaBlueprint";
const NEW_ARCANE = "/Lotus/Upgrades/CosmeticEnhancers/Test/TestArcane";

const indexText = [
  "ExportWarframes_en.json!00_wf",
  "ExportWeapons_en.json!00_wp",
  "ExportSentinels_en.json!00_se",
  "ExportUpgrades_en.json!00_up",
  "ExportRelicArcane_en.json!00_ra",
  "ExportManifest.json!00_img",
  "ExportRegions_en.json!00_rg",
].join("\n");

let compressedIndex: Buffer;
// Replaces the relic rows DE serves, for tests that need their own set.
let relicRowsOverride: unknown[] | null = null;

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
}

function indexResponse(): Response {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () =>
      compressedIndex.buffer.slice(
        compressedIndex.byteOffset,
        compressedIndex.byteOffset + compressedIndex.byteLength,
      ),
  } as unknown as Response;
}

const fetchMock = vi.fn(async (url: string) => {
  if (url === INDEX_URL) return indexResponse();
  if (url === `${MANIFEST_BASE}ExportWarframes_en.json!00_wf`)
    return jsonResponse({
      ExportWarframes: [{ uniqueName: SUIT, name: "Test Suit", masteryReq: 0 }],
    });
  if (url === `${MANIFEST_BASE}ExportWeapons_en.json!00_wp`)
    return jsonResponse({ ExportWeapons: [] });
  if (url === `${MANIFEST_BASE}ExportSentinels_en.json!00_se`)
    return jsonResponse({ ExportSentinels: [] });
  if (url === `${MANIFEST_BASE}ExportUpgrades_en.json!00_up`)
    return jsonResponse({
      ExportUpgrades: [
        {
          uniqueName: NEW_MOD,
          name: "Test Only Augment",
          rarity: "RARE",
          levelStats: [{ stats: ["a"] }, { stats: ["b"] }],
        },
        { uniqueName: BUNDLED_MOD, name: "Bundled Already" },
      ],
    });
  if (url === `${MANIFEST_BASE}ExportRelicArcane_en.json!00_ra`)
    return jsonResponse({
      ExportRelicArcane: relicRowsOverride ?? [
        {
          uniqueName: NEW_RELIC,
          name: "Test A1 Relic",
          relicRewards: [
            {
              rewardName: "/Lotus/StoreItems/Types/Recipes/Test",
              rarity: "RARE",
              tier: 0,
              itemCount: 1,
            },
            { rewardName: FORMA, rarity: "COMMON", tier: 0, itemCount: 2 },
          ],
        },
        {
          uniqueName: BROKEN_RELICS.noRarity,
          name: "Axi B1 Relic",
          relicRewards: [
            { rewardName: "/Lotus/StoreItems/Types/Recipes/Test", rarity: "RARE", itemCount: 1 },
            { rewardName: "/Lotus/StoreItems/Types/Recipes/NoRarity", tier: 0, itemCount: 1 },
          ],
        },
        {
          uniqueName: BROKEN_RELICS.noName,
          name: "Axi B2 Relic",
          relicRewards: [
            { rewardName: "/Lotus/StoreItems/Types/Recipes/Test", rarity: "RARE", itemCount: 1 },
            { rarity: "COMMON", tier: 0, itemCount: 1 },
          ],
        },
        {
          uniqueName: BROKEN_RELICS.badCount,
          name: "Axi B3 Relic",
          relicRewards: [
            { rewardName: "/Lotus/StoreItems/Types/Recipes/Test", rarity: "RARE", itemCount: 0 },
          ],
        },
        {
          uniqueName: BROKEN_RELICS.hole,
          name: "Axi B4 Relic",
          relicRewards: [
            { rewardName: "/Lotus/StoreItems/Types/Recipes/Test", rarity: "RARE", itemCount: 1 },
            null,
          ],
        },
        { uniqueName: NEW_ARCANE, name: "Test Arcane" },
        {
          uniqueName: PEP_ONLY_RELIC,
          name: "Axi C13 Relic",
          relicRewards: [{ rewardName: "/Lotus/StoreItems/Types/Test/Reward", rarity: "COMMON" }],
        },
        {
          uniqueName: WFCD_RELIC,
          name: "Requiem D Relic",
          relicRewards: [{ rewardName: "/Lotus/StoreItems/Types/Test/Reward", rarity: "COMMON" }],
        },
      ],
    });
  if (url === `${MANIFEST_BASE}ExportManifest.json!00_img`)
    return jsonResponse({
      Manifest: [
        { uniqueName: SUIT, textureLocation: SUIT_TEXTURE },
        { uniqueName: NEW_MOD, textureLocation: NEW_MOD_TEXTURE },
        { uniqueName: BUNDLED_MOD, textureLocation: "/Lotus/Interface/Bundled.png!00_zzz" },
      ],
    });
  if (url === `${MANIFEST_BASE}ExportRegions_en.json!00_rg`)
    return jsonResponse({
      ExportRegions: [
        // Really in the bundled package, so the live set must not carry it.
        { uniqueName: "SolNode1", name: "Galatea Live", systemName: "Neptune" },
        // DE's own spellings from the Tau update: trailing space, ALL CAPS.
        {
          uniqueName: "TauNode155",
          name: "Coral ",
          systemName: "Perita",
          systemIndex: 26,
          minEnemyLevel: 70,
          maxEnemyLevel: 75,
          missionIndex: 8,
        },
        { uniqueName: "TauNode124", name: "SURVIVAL", systemName: "FORNAX", systemIndex: 25 },
        { uniqueName: "TauNode999", name: "", systemName: "Perita" },
      ],
    });
  throw new Error(`unexpected fetch ${url}`);
});

async function importService() {
  vi.resetModules();
  return import("../../services/publicExportSource");
}

function callsTo(url: string): number {
  return fetchMock.mock.calls.filter(([u]) => u === url).length;
}

function compressIndex(text: string): Promise<Buffer> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lzma = require("lzma") as {
    compress: (data: string, mode: number, cb: (result: number[], err: unknown) => void) => void;
  };
  return new Promise((resolve, reject) =>
    lzma.compress(text, 1, (result, err) =>
      err
        ? reject(err instanceof Error ? err : new Error(String(err)))
        : resolve(Buffer.from(result)),
    ),
  );
}

describe("publicExportSource", () => {
  beforeEach(async () => {
    fs.rmSync(cachePath, { force: true });
    relicRowsOverride = null;
    compressedIndex = await compressIndex(indexText);
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fills missing item icons from DE's image manifest", async () => {
    const service = await importService();
    const { changed } = await service.refreshOverlayFromDE();
    expect(changed).toBe(true);

    const overlay = service.getOverlay();
    expect(overlay?.exports.ExportWarframes?.[SUIT]?.icon).toBe(
      "/Lotus/Interface/Icons/Test/TestSuit.png",
    );
    // full texture location (with content hash) stays available for mirror fallbacks
    expect(overlay?.images?.[SUIT]).toBe(SUIT_TEXTURE);
  });

  it("skips unchanged manifests on the next refresh and keeps enriched icons", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();

    const second = await importService();
    const { changed } = await second.refreshOverlayFromDE();
    expect(changed).toBe(false);

    // index re-checked, but no manifest was re-downloaded
    expect(callsTo(INDEX_URL)).toBe(2);
    expect(callsTo(`${MANIFEST_BASE}ExportWarframes_en.json!00_wf`)).toBe(1);
    expect(callsTo(`${MANIFEST_BASE}ExportManifest.json!00_img`)).toBe(1);

    expect(second.getOverlay()?.exports.ExportWarframes?.[SUIT]?.icon).toBe(
      "/Lotus/Interface/Icons/Test/TestSuit.png",
    );
  });

  it("carries a mod the bundled package never shipped", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    const mods = service.getOverlay()?.exports.ExportUpgrades;
    expect(mods?.[NEW_MOD]?.name).toBe("Test Only Augment");
    expect(mods?.[NEW_MOD]?.icon).toBe(
      "/Lotus/Interface/Cards/Images/Nightwave/TestOnlyAugmentMod.jpg",
    );
    // per-rank stat tables are the bulk of DE's export and nothing reads them
    expect(mods?.[NEW_MOD]?.levelStats).toBeUndefined();
  });

  it("leaves out what the bundled package already carries", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    expect(service.getOverlay()?.exports.ExportUpgrades?.[BUNDLED_MOD]).toBeUndefined();
    expect(service.getOverlay()?.images?.[BUNDLED_MOD]).toBeUndefined();
  });

  it("splits DE's shared relic and arcane manifest", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    const exports = service.getOverlay()?.exports;
    expect(exports?.ExportRelics?.[NEW_RELIC]?.name).toBe("Test A1 Relic");
    expect(exports?.ExportArcanes?.[NEW_ARCANE]?.name).toBe("Test Arcane");
    expect(exports?.ExportRelics?.[NEW_ARCANE]).toBeUndefined();
    expect(exports?.ExportArcanes?.[NEW_RELIC]).toBeUndefined();
  });

  it("keeps trimmed relic rewards on relic entries only", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    const exports = service.getOverlay()?.exports;
    // A count of one is the default; only a bonus count is kept.
    expect(exports?.ExportRelics?.[NEW_RELIC]?.relicRewards).toEqual([
      { rewardName: "/Lotus/StoreItems/Types/Recipes/Test", rarity: "RARE" },
      { rewardName: FORMA, rarity: "COMMON", itemCount: 2 },
    ]);
    expect(exports?.ExportArcanes?.[NEW_ARCANE]?.relicRewards).toBeUndefined();
  });

  it("keeps no rewards for a relic with any malformed row instead of a partial list", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    const relics = service.getOverlay()?.exports.ExportRelics;
    for (const uniqueName of Object.values(BROKEN_RELICS)) {
      expect(relics?.[uniqueName]?.relicRewards).toEqual([]);
    }
    expect(relics?.[NEW_RELIC]?.relicRewards).toHaveLength(2);
  });

  it("refetches the relic manifest once when the cache holds relics without rewards", async () => {
    fs.writeFileSync(
      cachePath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        index: { "ExportRelicArcane_en.json": "ExportRelicArcane_en.json!00_ra" },
        exports: {
          ExportRelics: { [NEW_RELIC]: { uniqueName: NEW_RELIC, name: "Test A1 Relic" } },
        },
      }),
      "utf8",
    );
    const relicUrl = `${MANIFEST_BASE}ExportRelicArcane_en.json!00_ra`;

    const first = await importService();
    await first.refreshOverlayFromDE();
    expect(callsTo(relicUrl)).toBe(1);
    expect(first.getOverlay()?.exports.ExportRelics?.[NEW_RELIC]?.relicRewards).toHaveLength(2);

    const second = await importService();
    await second.refreshOverlayFromDE();
    expect(callsTo(relicUrl)).toBe(1);
  });

  it.each([
    ["an empty relic map", { ExportRelics: {} }],
    ["no relic map", {}],
    [
      "relics trimmed without itemCount",
      {
        ExportRelics: {
          [NEW_RELIC]: {
            uniqueName: NEW_RELIC,
            name: "Test A1 Relic",
            relicRewards: [{ rewardName: FORMA, rarity: "COMMON" }],
          },
        },
      },
    ],
  ])(
    "refetches relics for a cache with %s that predates the relic data version",
    async (_label, exports) => {
      const first = await importService();
      await first.refreshOverlayFromDE();
      const current = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      expect(current.relicDataVersion).toBeTypeOf("number");
      // Same manifest hashes as DE serves now, but written before the version existed.
      delete current.relicDataVersion;
      current.exports = { ...current.exports, ExportRelics: undefined, ...exports };
      fs.writeFileSync(cachePath, JSON.stringify(current), "utf8");
      const relicUrl = `${MANIFEST_BASE}ExportRelicArcane_en.json!00_ra`;
      expect(callsTo(relicUrl)).toBe(1);

      const second = await importService();
      await second.refreshOverlayFromDE();
      expect(callsTo(relicUrl)).toBe(2);
      const relics = second.getOverlay()?.exports.ExportRelics;
      expect(relics?.[PEP_ONLY_RELIC]).toBeDefined();
      expect(relics?.[NEW_RELIC]?.relicRewards).toContainEqual({
        rewardName: FORMA,
        rarity: "COMMON",
        itemCount: 2,
      });
      expect(JSON.parse(fs.readFileSync(cachePath, "utf8")).relicDataVersion).toBeTypeOf("number");

      const third = await importService();
      await third.refreshOverlayFromDE();
      expect(callsTo(relicUrl)).toBe(2);
    },
  );

  it("reads the bundled WFCD relic list once per refresh, even when it fails", async () => {
    const actual = await vi.importActual<typeof import("../../services/bundledGameData")>(
      "../../services/bundledGameData",
    );
    const bundledRelics = Object.keys(actual.readPepExport("ExportRelics") ?? {}).slice(0, 4);
    expect(bundledRelics).toHaveLength(4);
    relicRowsOverride = bundledRelics.map((uniqueName) => ({
      uniqueName,
      name: "Axi Q1 Relic",
      relicRewards: [{ rewardName: "/Lotus/StoreItems/Types/Test/Reward", rarity: "COMMON" }],
    }));
    const readWfcdItems = vi.fn(() => {
      throw new Error("Relics.json unreadable");
    });
    vi.resetModules();
    vi.doMock("../../services/bundledGameData", () => ({ ...actual, readWfcdItems }));
    try {
      const service = await import("../../services/publicExportSource");
      await service.refreshOverlayFromDE();
      expect(readWfcdItems).toHaveBeenCalledTimes(1);
      // Unreadable list: trust the bundled relic export, so none is kept.
      expect(service.getOverlay()?.exports.ExportRelics).toBeUndefined();
    } finally {
      vi.doUnmock("../../services/bundledGameData");
    }
  });

  it("reuses a cache whose relics already carry rewards", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();

    const second = await importService();
    await second.refreshOverlayFromDE();

    expect(callsTo(`${MANIFEST_BASE}ExportRelicArcane_en.json!00_ra`)).toBe(1);
  });

  it("keeps a relic the bundled export lists without rewards and WFCD lacks", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    const relics = service.getOverlay()?.exports.ExportRelics;
    expect(relics?.[PEP_ONLY_RELIC]?.relicRewards).toEqual([
      { rewardName: "/Lotus/StoreItems/Types/Test/Reward", rarity: "COMMON" },
    ]);
    expect(relics?.[WFCD_RELIC]).toBeUndefined();
  });

  it("refetches when the cache predates the wider manifest coverage, keeping its exports", async () => {
    fs.writeFileSync(
      cachePath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        index: { ExportWarframes: "ExportWarframes_en.json!00_wf" },
        exports: { ExportWarframes: { [SUIT]: { uniqueName: SUIT, name: "Stale Suit" } } },
      }),
      "utf8",
    );

    const service = await importService();
    // an offline start still sees the last-good items, stale names and all
    expect(service.loadOverlayFromDisk()?.exports.ExportWarframes?.[SUIT]?.name).toBe("Stale Suit");
    await service.refreshOverlayFromDE();

    expect(callsTo(`${MANIFEST_BASE}ExportWarframes_en.json!00_wf`)).toBe(1);
    expect(service.getOverlay()?.exports.ExportWarframes?.[SUIT]?.name).toBe("Test Suit");
  });

  it("keeps the cached overlay when the index lists none of DE's manifests", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();
    const cached = fs.readFileSync(cachePath, "utf8");

    compressedIndex = await compressIndex("SomeRenamedExport_en.json!00_zz");
    const second = await importService();
    const { changed } = await second.refreshOverlayFromDE();

    expect(changed).toBe(false);
    expect(second.getOverlay()?.exports.ExportWarframes?.[SUIT]?.name).toBe("Test Suit");
    expect(fs.readFileSync(cachePath, "utf8")).toBe(cached);
  });

  it("leaves the cache file untouched when nothing changed", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();
    const cached = fs.readFileSync(cachePath, "utf8");

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // A rewrite would carry a new updatedAt stamp.
      vi.setSystemTime(Date.now() + 60_000);
      const second = await importService();
      const { changed } = await second.refreshOverlayFromDE();

      expect(changed).toBe(false);
      expect(fs.readFileSync(cachePath, "utf8")).toBe(cached);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rewrites a cache file it cannot read", async () => {
    fs.writeFileSync(cachePath, "{ not json", "utf8");

    const service = await importService();
    await service.refreshOverlayFromDE();

    const written = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    expect(written.exports.ExportWarframes[SUIT].name).toBe("Test Suit");
  });

  it("rewrites the cache when DE stops listing a manifest", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();

    compressedIndex = await compressIndex(
      indexText
        .split("\n")
        .filter((line) => !line.startsWith("ExportSentinels_en.json"))
        .join("\n"),
    );
    const second = await importService();
    const { changed } = await second.refreshOverlayFromDE();

    expect(changed).toBe(false);
    const written = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    expect(Object.keys(written.index)).not.toContain("ExportSentinels_en.json");
    expect(written.exports.ExportWarframes[SUIT].name).toBe("Test Suit");
  });

  it("names nodes the bundled region table lacks, tidying DE's spelling", async () => {
    const service = await importService();
    await service.refreshOverlayFromDE();

    expect(service.getLiveRegions()).toEqual({
      TauNode155: { name: "Coral", systemName: "Perita" },
      TauNode124: { name: "Survival", systemName: "Fornax" },
    });
  });

  it("keeps live regions from the cache without re-downloading them", async () => {
    const first = await importService();
    await first.refreshOverlayFromDE();

    const second = await importService();
    expect(second.loadOverlayFromDisk()).not.toBeNull();
    expect(second.getLiveRegions().TauNode155?.name).toBe("Coral");
    await second.refreshOverlayFromDE();

    expect(callsTo(`${MANIFEST_BASE}ExportRegions_en.json!00_rg`)).toBe(1);
    expect(second.getLiveRegions().TauNode124?.systemName).toBe("Fornax");
  });

  it("keeps item gaps when the region manifest fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("ExportRegions_en.json")) throw new Error("region outage");
        return fetchMock(url);
      }),
    );

    const service = await importService();
    const { changed } = await service.refreshOverlayFromDE();

    expect(changed).toBe(true);
    expect(service.getOverlay()?.exports.ExportWarframes?.[SUIT]?.name).toBe("Test Suit");
    expect(service.getLiveRegions()).toEqual({});
  });

  it("keeps a region refresh that succeeded when the image manifest fails", async () => {
    const failImages = () =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.includes("ExportManifest.json")) throw new Error("image outage");
          return fetchMock(url);
        }),
      );
    failImages();

    const service = await importService();
    const { changed } = await service.refreshOverlayFromDE();

    expect(changed).toBe(false);
    expect(service.getLiveRegions().TauNode155).toEqual({ name: "Coral", systemName: "Perita" });
  });

  it("persists regions onto a cache that predates them when items fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("ExportRegions_en.json")) throw new Error("region outage");
        return fetchMock(url);
      }),
    );
    const first = await importService();
    await first.refreshOverlayFromDE();
    const before = JSON.parse(fs.readFileSync(cachePath, "utf8")) as { regions?: unknown };
    expect(before.regions).toBeUndefined();
    // Drop the images so the second refresh has to download the (failing) image manifest.
    delete (before as { images?: unknown; imagesIndex?: unknown }).images;
    delete (before as { images?: unknown; imagesIndex?: unknown }).imagesIndex;
    fs.writeFileSync(cachePath, JSON.stringify(before));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("ExportManifest.json")) throw new Error("image outage");
        return fetchMock(url);
      }),
    );
    const second = await importService();
    await second.refreshOverlayFromDE();

    expect(second.getLiveRegions().TauNode155).toEqual({ name: "Coral", systemName: "Perita" });
    const after = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      regions?: Record<string, unknown>;
      exports?: Record<string, unknown>;
    };
    expect(after.regions?.TauNode155).toEqual({ name: "Coral", systemName: "Perita" });
    expect(after.exports?.ExportWarframes).toBeDefined();
  });

  it("gives up on a stalled download and can refresh again afterwards", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_url: string, init?: { signal?: AbortSignal }) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true,
              });
            }),
        ),
      );

      const service = await importService();
      const stalled = service.refreshOverlayFromDE();
      await vi.advanceTimersByTimeAsync(120_000);
      await expect(stalled).resolves.toEqual({ changed: false });
      expect(fs.existsSync(cachePath)).toBe(false);

      vi.useRealTimers();
      vi.stubGlobal("fetch", fetchMock);
      const { changed } = await service.refreshOverlayFromDE();
      expect(changed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
