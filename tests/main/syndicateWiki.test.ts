import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DEFAULT_GAME_LOCALE, setGameLocale } from "../../services/gameLocale";
import { buildDatabase, lookupItem, toIconMirrorUrl } from "../../services/itemDatabase";
import * as bundled from "../../services/bundledGameData";
import { packIconSource } from "../../services/itemIconFallbacks";
import * as publicExportSource from "../../services/publicExportSource";
import type { ISyndicate, IVendor } from "warframe-public-export-plus";
import { getSyndicateWiki } from "../../services/syndicateWiki";
import { SYNDICATE_RANKS } from "../../src/data/syndicateRanks";

const portrait = "/Lotus/Types/Items/ShipDecos/ZarimanApartment/ZARxMomPortrait";
const kinSigil = "https://browse.wf/Lotus/Interface/Icons/Syndicates/SyndicateOstronRankSigilE.png";

beforeAll(() => buildDatabase());
afterEach(() => setGameLocale(DEFAULT_GAME_LOCALE));

function entry(tag: string) {
  return getSyndicateWiki().syndicates.find((s) => s.tag === tag)!;
}

function offering(tag: string, itemType: string) {
  return entry(tag).offerings.find((o) => o.itemType === itemType);
}

function wikiItems() {
  const { syndicates, vendors } = getSyndicateWiki();
  const vendorItems = vendors.flatMap((vendor) => vendor.groups.flatMap((group) => group.items));
  return [
    ...syndicates.flatMap((row) => [...row.tradeIns, ...row.offerings]),
    ...vendorItems,
    ...vendorItems.flatMap((item) => item.prices),
  ];
}

it("groups the planner rows and adds rankless and milestone syndicates", () => {
  const wiki = getSyndicateWiki();
  expect(wiki.locale).toBe("en");
  expect(wiki.syndicates.map((s) => s.tag)).toEqual([
    ...SYNDICATE_RANKS.filter((s) => s.kind !== "other").map((s) => s.tag),
    "ConclaveSyndicate",
    "LibrarySyndicate",
    "KahlSyndicate",
    "NightcapJournalSyndicate",
  ]);
  expect(entry("ArbitersSyndicate")).toMatchObject({
    kind: "aligned",
    dailyField: "DailyAffiliation",
    name: "Arbiters of Hexis",
  });
  expect(entry("ArbitersSyndicate").ranks[0]).toMatchObject({
    level: -2,
    minStanding: -71000,
    maxStanding: -27000,
  });
  expect(
    entry("ArbitersSyndicate").offerings.find((o) => o.itemType.endsWith("/SyndicateArmorPackAH")),
  ).toMatchObject({
    name: "Hexis Armor Set",
    category: "cosmetics",
    requiredRank: 5,
    standingCost: 125000,
  });
  expect(entry("CetusSyndicate")).toMatchObject({
    kind: "openWorld",
    colour: "#f7facb",
    backgroundColour: "#b3371a",
    tradeInsCappedByDailyLimit: true,
  });
  expect(entry("CetusSyndicate").ranks[4]).toMatchObject({
    title: "KIN",
    perks: expect.any(String),
    sigilUrl: toIconMirrorUrl(kinSigil),
    sigilFallbackUrl: kinSigil,
  });
  expect(entry("ConclaveSyndicate").kind).toBe("other");
  expect(entry("TauFornaxSyndicate")).toMatchObject({
    community: true,
    kind: "openWorld",
    dailyBin: "TAUFORNAX",
    name: "Fornax Alliance",
    colour: null,
    iconPath: null,
    description: null,
    offerings: [],
    tradeIns: [],
  });
  expect(entry("TauFornaxSyndicate").ranks).toHaveLength(5);
  expect(entry("HighMoonSyndicate").dailyBin).toBe("HIGHMOON");
});

it("omits the rank sigil fallback when the icon mirror is disabled", () => {
  vi.stubEnv("WFHELPER_ICON_MIRROR_DISABLED", "1");
  try {
    buildDatabase();
    expect(entry("CetusSyndicate").ranks[4]).toMatchObject({
      sigilUrl: kinSigil,
      sigilFallbackUrl: null,
    });
  } finally {
    vi.unstubAllEnvs();
    buildDatabase();
  }
});

it("provides a distinct HTTPS fallback for every mirrored wiki item icon", () => {
  const items = wikiItems();
  const missing = items.filter((item) => item.iconUrl && !item.iconFallbackUrl);
  expect([...new Set(missing.map((item) => item.itemType))].sort()).toEqual([]);
  for (const { itemType, iconUrl, iconFallbackUrl } of items) {
    if (iconUrl) {
      expect(iconFallbackUrl, itemType).not.toBe(iconUrl);
      expect(new URL(iconFallbackUrl!).protocol, itemType).toBe("https:");
    } else {
      expect(iconFallbackUrl, itemType).toBeNull();
    }
  }
});

it("omits wiki item icon fallbacks when the icon mirror is disabled", () => {
  vi.stubEnv("WFHELPER_ICON_MIRROR_DISABLED", "1");
  try {
    buildDatabase();
    for (const { itemType, iconFallbackUrl } of wikiItems()) {
      expect(iconFallbackUrl, itemType).toBeNull();
    }
  } finally {
    vi.unstubAllEnvs();
    buildDatabase();
  }
});

it("keeps Simaris rankless and suppresses standing for both milestone ladders", () => {
  const simaris = entry("LibrarySyndicate");
  expect(simaris).toMatchObject({
    kind: "rankless",
    dailyField: "DailyAffiliationLibrary",
    dailyBin: "LIBRARY",
    ranks: [],
    tradeInsCappedByDailyLimit: false,
    tradeIns: [
      { itemType: "/Lotus/Types/Items/SyndicateDogTags/UniversalSyndicateDogTag", standing: 1000 },
    ],
  });
  expect(simaris.offerings).toHaveLength(103);
  expect(simaris.offerings[0]).toMatchObject({
    standingCost: 0,
    creditsCost: 5000,
    requiredRank: null,
  });
  for (const tag of ["KahlSyndicate", "NightcapJournalSyndicate"]) {
    const row = entry(tag);
    expect(row).toMatchObject({ kind: "milestone", dailyBin: "KAHL", dailyField: null });
    expect(row.ranks).toHaveLength(5);
    for (const rank of row.ranks)
      expect(rank).toMatchObject({ minStanding: null, maxStanding: null });
  }
});

it("caches full wiki data by game language", () => {
  const english = getSyndicateWiki();
  setGameLocale("ko");
  expect(entry("ArbitersSyndicate").name).toBe("아비터즈 오브 헥시스");
  expect(entry("SteelMeridianSyndicate").ranks[0].title).toBe("적");
  expect(entry("LibrarySyndicate").tradeIns[0].name).not.toBe(
    english.syndicates.find((s) => s.tag === "LibrarySyndicate")!.tradeIns[0].name,
  );
  setGameLocale("en");
  expect(getSyndicateWiki()).toBe(english);
});

it("refreshes cached item names and icons after an item database rebuild", () => {
  expect(offering("ZarimanSyndicate", portrait)).toMatchObject({ iconUrl: null });
  const before = getSyndicateWiki();
  const icon = "/Lotus/Interface/Icons/TestPortrait.png";
  const overlay = vi.spyOn(publicExportSource, "getOverlay").mockReturnValue({
    exports: { ExportCustoms: { [portrait]: { name: "Test Portrait", icon } } },
    images: null,
  });
  try {
    buildDatabase();
    const after = getSyndicateWiki();
    expect(after).not.toBe(before);
    expect(offering("ZarimanSyndicate", portrait)).toMatchObject({
      name: "Test Portrait",
      iconUrl: toIconMirrorUrl("https://browse.wf" + icon),
      iconFallbackUrl: "https://browse.wf" + icon,
    });
    expect(getSyndicateWiki()).toBe(after);
  } finally {
    overlay.mockRestore();
    buildDatabase();
  }
});

it("prefers the DE texture over browse.wf for an offering's icon fallback", () => {
  const icon = "/Lotus/Interface/Icons/TestPortrait.png";
  const texture = "/Lotus/Interface/Icons/Test Portrait.jpg!00_123abc";
  const overlay = vi.spyOn(publicExportSource, "getOverlay").mockReturnValue({
    exports: { ExportCustoms: { [portrait]: { name: "Test Portrait", icon } } },
    images: { [portrait]: texture },
  });
  try {
    buildDatabase();
    expect(lookupItem(portrait)?.browseWfUrl).toBe("https://browse.wf" + icon);
    expect(offering("ZarimanSyndicate", portrait)?.iconFallbackUrl).toBe(
      "https://content.warframe.com/PublicExport" + encodeURI(texture),
    );
  } finally {
    overlay.mockRestore();
    buildDatabase();
  }
});

it("resolves cosmetic icons from the shared item database", () => {
  for (const id of ["SmokeEphemera", "ArchonShardEphemera"])
    expect(lookupItem("/Lotus/Upgrades/Skins/Effects/" + id)?.imageUrl).toBeTruthy();
  expect(
    entry("LibrarySyndicate").offerings.find((o) => o.itemType.endsWith("/LibrarianHelios")),
  ).toMatchObject({ category: "cosmetics", iconUrl: expect.any(String) });
});

it("serves mirrored pack art through the wiki fallback", () => {
  const itemType = "/Lotus/Types/Packages/SyndicateArmorPackSM";
  const pack = offering("SteelMeridianSyndicate", itemType);
  const source = packIconSource("/Lotus/Types/StoreItems/Packages/SyndicateArmorPackSM");
  expect(source).toEqual(expect.any(String));
  expect(pack?.iconUrl).toBe(toIconMirrorUrl(source));
  expect(pack?.iconFallbackUrl).toBe(source);
});

it.each([
  [
    "LibrarySyndicate",
    "/Lotus/Types/BoosterPacks/SingleSentinelRandomArtifact",
    "/Lotus/Upgrades/Mods/Randomized/RawSentinelWeaponRandomMod",
  ],
  [
    "QuillsSyndicate",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpBlueprint",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon",
  ],
])("borrows the donor icon for %s offering %s", (tag, itemType, donor) => {
  const icon = lookupItem(donor)?.imageUrl;
  expect(icon).toEqual(expect.any(String));
  expect(offering(tag, itemType)?.iconUrl).toBe(icon);
});

it("keeps vendor pools separate from live stock and counts only known selections", () => {
  const vendors = getSyndicateWiki().vendors;
  const weekly = { kind: "rotating", periodHours: 168, anchor: "2020-11-16T00:00:00.000Z" };
  const commissions = { kind: "rotating", periodHours: 8, anchor: null };
  const permanent = { kind: "static" };
  const shards = { ...weekly, anchor: "2022-09-12T00:00:00.000Z" };
  const decor = { kind: "rotating", periodHours: 24, anchor: null };
  for (const vendor of vendors) {
    expect(vendor.live).toBe(false);
    expect(vendor.name.trim()).toBeTruthy();
  }
  expect(
    vendors.map((v) => [
      v.id.replace("/Lotus/Types/Game/VendorManifests/", ""),
      v.syndicateTag,
      ...v.groups.map((g) => [g.cadence, g.items.length, g.offeredPerCycle]),
    ]),
  ).toEqual([
    ["Kahl/ChipperVendorManifest", "KahlSyndicate", [permanent, 19, 19]],
    ["Zariman/ArchimedeanVendorManifest", "ZarimanSyndicate", [weekly, 1, null], [permanent, 2, 2]],
    ["Zariman/ZarimanCommisionsManifestArchimedean", "ZarimanSyndicate", [commissions, 5, 5]],
    [
      "EntratiLabs/EntratiLabVendorManifest",
      "EntratiLabSyndicate",
      [decor, 14, null],
      [shards, 3, null],
    ],
    ["EntratiLabs/EntratiLabsCommisionsManifest", "EntratiLabSyndicate", [commissions, 3, 3]],
    ["TheHex/HexScaldranWeaponsVendorManifest", "HexSyndicate", [permanent, 15, 15]],
    ["TheHex/Temple1999VendorManifest", "HexSyndicate", [permanent, 21, 21], [weekly, 1, null]],
    ["TheHex/Nova1999ConquestShopManifest", "HexSyndicate", [permanent, 5, 5], [weekly, 3, 3]],
    [
      "Solaris/NightcapVendorManifest",
      "NightcapJournalSyndicate",
      [permanent, 42, 42],
      [weekly, 3, 3],
    ],
    [
      "Hubs/TeshinHardModeVendorManifest",
      null,
      [permanent, 21, 21],
      [weekly, 2, 2],
      [weekly, 9, null],
    ],
  ]);
  expect(vendors[0].groups[0].items[0]).toMatchObject({ requiredRank: 2, prices: [{ count: 60 }] });
  expect(vendors[1].groups[0].items[0]).toMatchObject({
    quantity: 35000,
    purchaseLimit: 1,
    prices: [{ count: 5 }],
  });
  expect(vendors[3].groups[1].items[0]).toMatchObject({ requiredRank: 5, standingCost: 30000 });
});

it("includes every favour, trade-in and vendor offer and tracks missing art by base path", () => {
  const data = bundled.readPepExport("ExportSyndicates") as Record<string, ISyndicate>;
  const missing = new Set<string>();
  for (const row of getSyndicateWiki().syndicates) {
    expect(row.offerings.map((o) => o.storeItem)).toEqual(
      (data[row.tag]?.favours ?? []).map((f) => f.storeItem),
    );
    expect(row.tradeIns.map((o) => o.itemType)).toEqual(
      (data[row.tag]?.medallions ?? []).map((m) => m.itemType),
    );
    for (const item of [...row.offerings, ...row.tradeIns]) {
      expect(item.name.trim(), item.itemType).toBeTruthy();
      if (!item.iconUrl) missing.add(item.itemType);
    }
  }
  const manifests = bundled.readPepExport("ExportVendors") as Record<string, IVendor>;
  for (const vendor of getSyndicateWiki().vendors) {
    const items = vendor.groups.flatMap((g) => g.items);
    const offers = manifests[vendor.id].items;
    expect(items.map((i) => i.storeItem).sort()).toEqual(offers.map((i) => i.storeItem).sort());
    const prices = items.flatMap((i) => i.prices);
    expect(prices.map((p) => p.itemType).sort()).toEqual(
      offers.flatMap((i) => (i.itemPrices ?? []).map((p) => p.ItemType)).sort(),
    );
    for (const item of [...items, ...prices]) {
      expect(item.name.trim(), item.itemType).toBeTruthy();
      expect(item.itemType).not.toMatch(/^\/Lotus\/StoreItems\//);
      if (!item.iconUrl) missing.add(item.itemType);
    }
  }
  expect([...missing].sort()).toEqual([
    "/Lotus/Types/Items/ShipDecos/ZarimanApartment/ZARxMomPortrait",
    "/Lotus/Types/Keys/SyndicateCacheHuntBaseKeyItem",
    "/Lotus/Types/StoreItems/SlotItems/PvPLoadoutSlotItem",
  ]);
});

it("shows Kaya's free and fixed Peely Paks with the sticker pack's art", () => {
  const kaya = getSyndicateWiki().vendors.find((v) =>
    v.id.endsWith("/Nova1999ConquestShopManifest"),
  )!;
  const packs = kaya.groups
    .flatMap((g) => g.items)
    .filter((i) => i.itemType.includes("/1999StickersPack"));
  const source = packIconSource("/Lotus/Types/BoosterPacks/1999StickersPackEchoesArchimedea");
  expect(source).toBe(
    "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Resources/1999Wf/StickerPack.png",
  );
  expect(packs.map((p) => p.itemType.split("/").pop()).sort()).toEqual([
    "1999StickersPackEchoesArchimedea",
    "1999StickersPackEchoesArchimedeaFixed",
    "1999StickersPackEchoesArchimedeaFree",
  ]);
  for (const pack of packs) {
    expect(pack).toMatchObject({ iconUrl: toIconMirrorUrl(source), iconFallbackUrl: source });
  }
});

it("keeps planner ranks available when the export cannot be read", () => {
  setGameLocale("de");
  const read = vi.spyOn(bundled, "readPepExport").mockImplementationOnce(() => {
    throw new Error("unreadable");
  });
  try {
    expect(entry("CetusSyndicate").ranks).toHaveLength(5);
    expect(entry("CetusSyndicate").offerings).toEqual([]);
    expect(entry("CetusSyndicate").dailyBin).toBe("CETUS");
    expect(entry("LibrarySyndicate")).toMatchObject({
      name: "Cephalon Simaris",
      dailyBin: null,
      dailyField: "DailyAffiliationLibrary",
    });
    expect(entry("KahlSyndicate")).toMatchObject({ dailyBin: null, dailyField: null });
  } finally {
    read.mockRestore();
  }
});

it("classifies Ostron offerings, leaving only the relic pack in Other", () => {
  const items = entry("CetusSyndicate").offerings;
  const counts: Record<string, number> = { weapons: 0, resources: 0 };
  for (const { category } of items) counts[category] = (counts[category] ?? 0) + 1;
  expect(counts).toEqual({
    mods: 6,
    arcanes: 6,
    weapons: 0,
    blueprints: 57,
    cosmetics: 25,
    gear: 23,
    resources: 0,
    other: 1,
  });
  expect(items.filter((item) => item.category === "other").map((item) => item.itemType)).toEqual([
    "/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack",
  ]);
});

it("classifies Simaris Captura scenes as cosmetics", () => {
  const items = entry("LibrarySyndicate").offerings;
  const counts: Record<string, number> = {};
  for (const { category } of items) counts[category] = (counts[category] ?? 0) + 1;
  expect(counts).toEqual({
    blueprints: 56,
    cosmetics: 12,
    gear: 2,
    mods: 18,
    other: 1,
    resources: 11,
    weapons: 3,
  });
  const misc = "/Lotus/Types/Items/MiscItems/";
  for (const scene of [
    "PhotoboothTileWhiteBox",
    "PhotoboothTileSyndicateSimarisDerelictHub",
    "PhotoboothTileSyndicateSimarisOnslaught",
  ]) {
    expect(offering("LibrarySyndicate", misc + scene)?.category).toBe("cosmetics");
  }
  expect(offering("LibrarySyndicate", misc + "DangerRoomKey")?.category).toBe("resources");
});
