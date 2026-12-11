import { beforeAll, describe, expect, it, vi } from "vitest";

// Made-up uniqueNames no package will ship; the guard test below fails if a
// data bump ever adds one, since bundled wins over the overlay on a clash.
const OVERLAY_MOD = "/Lotus/Upgrades/Mods/Pistol/OverlayOnlyTestPistolAugmentMod";
const OVERLAY_RELIC = "/Lotus/Types/Game/Projections/OverlayOnlyTestVoidProjectionGold";
const OVERLAY_RELIC_BASE = "/Lotus/Types/Game/Projections/OverlayOnlyTestProjectionBase";
const NEW_BLUEPRINT = "/Lotus/Types/Recipes/Components/OverlayOnlyGadgetBlueprint";
const NEW_RESULT = "/Lotus/Types/Items/Gameplay/OverlayOnlyGadget";

vi.mock("../../services/publicExportSource", () => ({
  loadOverlayFromDisk: () => null,
  refreshOverlayFromDE: async () => ({ changed: false }),
  getOverlay: () => ({
    exports: {
      ExportUpgrades: {
        [OVERLAY_MOD]: {
          uniqueName: OVERLAY_MOD,
          name: "Overlay Only Test Coils",
          icon: "/Lotus/Interface/Cards/Images/Nightwave/OverlayOnlyTestPistolAugmentMod.jpg",
        },
      },
      ExportResources: {
        [OVERLAY_RELIC]: {
          uniqueName: OVERLAY_RELIC,
          name: "Overlay Only Test Relic",
          parentName: OVERLAY_RELIC_BASE,
        },
        [OVERLAY_RELIC_BASE]: { uniqueName: OVERLAY_RELIC_BASE, name: "Void Projection" },
        [NEW_RESULT]: { uniqueName: NEW_RESULT, name: "Overlay Only Gadget" },
      },
      ExportRecipes: {
        [NEW_BLUEPRINT]: {
          uniqueName: NEW_BLUEPRINT,
          resultType: NEW_RESULT,
          buildPrice: 5000,
          buildTime: 3600,
          num: 1,
          ingredients: [{ ItemType: "/Lotus/Types/Items/MiscItems/Circuits", ItemCount: 10 }],
        },
      },
    },
    images: null,
  }),
}));

import * as bundled from "../../services/bundledGameData";
import * as itemDb from "../../services/itemDatabase";

const FIXTURE_NAMES = [OVERLAY_MOD, OVERLAY_RELIC, OVERLAY_RELIC_BASE, NEW_BLUEPRINT, NEW_RESULT];
const REQUIRED_EXPORTS = ["ExportUpgrades", "ExportRelics", "ExportResources", "ExportRecipes"];
const BUNDLED_EXPORTS = [
  "ExportUpgrades",
  "ExportRelics",
  "ExportResources",
  "ExportRecipes",
  "ExportWarframes",
  "ExportWeapons",
  "ExportSentinels",
  "ExportKeys",
  "ExportGear",
  "ExportArcanes",
  "ExportMisc",
  "ExportRailjackWeapons",
  "ExportFusionBundles",
  "ExportCustoms",
  "ExportFlavour",
  "ExportDrones",
];

describe("overlay fixtures", () => {
  it("are absent from the real bundled exports", () => {
    // bundledGameData reads the package files directly, so the publicExportSource mock does not touch it.
    const clashes: string[] = [];
    for (const exportName of BUNDLED_EXPORTS) {
      const table = bundled.readPepExport(exportName);
      if (REQUIRED_EXPORTS.includes(exportName)) {
        expect(table, `${exportName} should load`).toBeDefined();
      }
      for (const name of FIXTURE_NAMES) {
        if (table && name in table) clashes.push(`${exportName}: ${name}`);
      }
    }

    expect(clashes).toEqual([]);
  });
});

describe("itemDatabase DE overlay gap-fill", () => {
  beforeAll(() => {
    itemDb.buildDatabase();
  });

  it("names a mod the bundled package never shipped", () => {
    const mod = itemDb.lookupItem(OVERLAY_MOD);

    expect(mod?.name).toBe("Overlay Only Test Coils");
    expect(mod?.category).toBe("Mod");
    expect(mod?.nameIsFallback).toBeUndefined();
  });

  it("names a relic DE lists only under resources", () => {
    expect(itemDb.lookupItem(OVERLAY_RELIC)?.name).toBe("Overlay Only Test Relic");
  });

  it("files a relic DE lists only under resources as a Relic", () => {
    expect(itemDb.lookupItem(OVERLAY_RELIC)?.category).toBe("Relic");
  });

  it("leaves the projection base type a Resource", () => {
    expect(itemDb.lookupItem(OVERLAY_RELIC_BASE)?.category).toBe("Resource");
  });

  it("takes a recipe from the overlay without calling its blueprint a market offer", () => {
    const built = itemDb.lookupItem(NEW_RESULT);

    expect(built?.name).toBe("Overlay Only Gadget");
    expect(itemDb.getRendererLookup()[NEW_BLUEPRINT]?.buildsProduct).toBe(NEW_RESULT);
    expect(built?.marketBuyable).toBeUndefined();
  });
});
