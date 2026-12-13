/// <reference lib="dom" />

import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../services/publicExportSource", () => ({
  loadOverlayFromDisk: () => null,
  refreshOverlayFromDE: async () => ({ changed: false }),
  getOverlay: () => null,
}));

import { setGameLocale } from "../../services/gameLocale";
import { buildDatabase, getRendererLookup, toIconMirrorUrl } from "../../services/itemDatabase";
import {
  borrowedIconUrl,
  packIconSource,
  readBoosterIconSources,
} from "../../services/itemIconFallbacks";
import { parseInventory } from "../../src/lib/inventory.js";
import type {} from "../../src/types/global.js";
import type { ItemDbEntry } from "../../src/types/inventory.js";

const BOOM = "/Lotus/Types/Sentinels/SentinelPrecepts/BoomStick";
const SWIFT = "/Lotus/Types/Sentinels/SentinelPrecepts/SwiftDeth";
const VAPORIZE = "/Lotus/Types/Sentinels/SentinelPrecepts/Vaporize";
const DETHCUBE = "/Lotus/Types/Sentinels/SentinelPowersuits/DethCubePowerSuit";
const TRAINING = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier";
const AMP = `${TRAINING}/OperatorTrainingAmpWeapon`;
const PRISM = `${TRAINING}/SentAmpTrainingBarrel`;

describe("readBoosterIconSources", () => {
  it("reads the affinity booster icon source from the export", () => {
    const booster = "/Lotus/Types/StoreItems/Boosters/AffinityBoosterStoreItem";
    expect(readBoosterIconSources()[booster]).toBe(
      "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Boosters/AffinityBooster.png",
    );
  });
});

describe("packIconSource", () => {
  it.each([
    [
      "/Lotus/Types/StoreItems/Packages/SyndicateArmorPackSM",
      "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackSM.png",
    ],
    [
      "/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack",
      "/Lotus/Interface/Icons/StoreIcons/Pickups/VoidProjectionRandom.png",
    ],
  ])("reads the exported icon for %s without indexing the pack", (uniqueName, iconPath) => {
    expect(packIconSource(uniqueName)).toBe("https://browse.wf" + iconPath);
    expect(getRendererLookup()[uniqueName]).toBeUndefined();
  });

  it("returns null for an unknown item", () => {
    expect(packIconSource("unknown")).toBeNull();
  });
});

describe("borrowedIconUrl", () => {
  const items = {
    [DETHCUBE]: { imageUrl: "https://example.com/dethcube.png" },
    [PRISM]: { imageUrl: null },
  };

  it("returns the source URL unchanged", () => {
    expect(borrowedIconUrl(BOOM, items)).toBe(items[DETHCUBE].imageUrl);
  });

  it("returns null when the source has no image", () => {
    expect(borrowedIconUrl(AMP, items)).toBeNull();
  });

  it("returns null for an unknown item", () => {
    expect(borrowedIconUrl("unknown", items)).toBeNull();
  });

  it("borrows store art only when the underlying item has an image", () => {
    const bases = {
      "/Lotus/Types/A": { imageUrl: "https://example.com/a.png" },
      "/Lotus/Types/B": { imageUrl: null },
    };
    expect(borrowedIconUrl("/Lotus/Types/StoreItems/A", bases)).toBe(
      bases["/Lotus/Types/A"].imageUrl,
    );
    expect(borrowedIconUrl("/Lotus/Types/StoreItems/B", bases)).toBeNull();
    expect(borrowedIconUrl("/Lotus/Types/StoreItems/C", bases)).toBeNull();
  });
});

beforeAll(() => {
  setGameLocale("en");
  buildDatabase();
});

describe("unlisted inventory items", () => {
  it.each([
    [BOOM, "Boom Stick", DETHCUBE],
    [AMP, "Mote Amp", PRISM],
  ])("provides the name and borrowed icon for %s", (key, name, source) => {
    const lookup = getRendererLookup();
    expect(lookup[source].imageUrl).toEqual(expect.any(String));
    expect(lookup[key]).toMatchObject({ name, imageUrl: lookup[source].imageUrl });
  });

  it("provides Swift Deth's framed mod card", () => {
    const mirrorBaseUrl = (
      process.env.WFHELPER_ICON_MIRROR_URL || "https://assets.wfhelper.com"
    ).replace(/\/+$/, "");
    expect(getRendererLookup()[SWIFT]).toMatchObject({
      name: "Swift Deth",
      imageUrl: `${mirrorBaseUrl}/mod-art/SwiftDethMod.webp`,
      cardArt: true,
    });
  });

  it("shows the inventory artwork and groups the precepts with Vaporize", () => {
    const lookup = getRendererLookup();
    const cards = parseInventory(
      {
        OperatorAmps: [
          {
            ItemType: AMP,
            ModularParts: [
              `${TRAINING}/SentAmpTrainingGrip`,
              `${TRAINING}/SentAmpTrainingChassis`,
              PRISM,
            ],
          },
        ],
        RawUpgrades: [
          { ItemType: BOOM, ItemCount: 1 },
          { ItemType: SWIFT, ItemCount: 1 },
          { ItemType: VAPORIZE, ItemCount: 1 },
        ],
      },
      lookup as unknown as Record<string, ItemDbEntry>,
    );
    expect(cards.find((card) => card.internalName === AMP)).toMatchObject({
      name: "Mote Amp",
      imageUrl: lookup[PRISM].imageUrl,
    });
    const vaporize = cards.find((card) => card.internalName === VAPORIZE);
    expect(vaporize).toMatchObject({ categoryLabel: "Mod" });
    expect(cards.find((card) => card.internalName === BOOM)).toMatchObject({
      name: "Boom Stick",
      imageUrl: lookup[DETHCUBE].imageUrl,
      categoryLabel: "Mod",
      inventoryGroup: vaporize?.inventoryGroup,
    });
    expect(cards.find((card) => card.internalName === SWIFT)).toMatchObject({
      name: "Swift Deth",
      imageUrl: lookup[SWIFT].imageUrl,
      cardArt: true,
      categoryLabel: "Mod",
      inventoryGroup: vaporize?.inventoryGroup,
    });
  });
});

describe("store item icons", () => {
  it.each(["Types/Items/MiscItems/Kuva", "Upgrades/Mods/Randomized/RawRifleRandomMod"])(
    "uses the underlying item's icon for %s",
    (path) => {
      const lookup = getRendererLookup();
      const imageUrl = lookup[`/Lotus/StoreItems/${path}`].imageUrl;
      expect(imageUrl).toEqual(expect.any(String));
      expect(imageUrl).toBe(lookup[`/Lotus/${path}`].imageUrl);
    },
  );

  it("uses the exported affinity booster icon", () => {
    const booster = "/Lotus/Types/StoreItems/Boosters/AffinityBoosterStoreItem";
    expect(getRendererLookup()[booster].imageUrl).toBe(
      toIconMirrorUrl(
        "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Boosters/AffinityBooster.png",
      ),
    );
  });

  it("leaves items without an icon source unresolved", () => {
    const fuser = "/Lotus/StoreItems/Upgrades/Mods/Fusers/LegendaryModFuser";
    expect(getRendererLookup()[fuser].imageUrl).toBeNull();
  });
});
