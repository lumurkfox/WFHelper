import { statSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { SyndicateWikiData } from "../../../../config/shared/syndicateWikiTypes";
import { BUNDLED_WIKI_ART, withBundledArt } from "../../../../src/lib/syndicates/bundledArt";

const negative = "https://browse.wf/Lotus/Interface/Icons/Syndicates/SyndicateNegativeRank1.png";
const armour =
  "https://browse.wf/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackSM.png";
const mirror = "https://assets.wfhelper.com/icons/abc.png";

async function realWiki() {
  // Keep main-process dependencies out of the renderer's TypeScript project.
  const { buildDatabase } = await vi.importActual<{ buildDatabase(): void }>(
    "../../../../services/itemDatabase",
  );
  const { getSyndicateWiki } = await vi.importActual<{ getSyndicateWiki(): SyndicateWikiData }>(
    "../../../../services/syndicateWiki",
  );
  buildDatabase();
  return getSyndicateWiki();
}

it("ships a 128px file for every bundled image", () => {
  const urls = Object.values(BUNDLED_WIKI_ART);
  expect(urls).toHaveLength(27);
  expect(new Set(urls).size).toBe(urls.length);
  for (const url of urls) expect(statSync(new URL(url)).isFile()).toBe(true);
});

it("swaps a mirrored or raw browse.wf image for the bundled copy", () => {
  const item = { itemType: "x", name: "x", standing: 1 };
  const data: SyndicateWikiData = {
    locale: "en",
    syndicates: [
      {
        tag: "SteelMeridianSyndicate",
        name: "Steel Meridian",
        description: null,
        kind: "aligned",
        colour: null,
        backgroundColour: null,
        iconPath: null,
        dailyBin: null,
        dailyField: null,
        wikiPage: "Steel Meridian",
        community: false,
        ranks: [
          {
            level: -1,
            title: "Disfavored",
            minStanding: null,
            maxStanding: null,
            perks: null,
            sigilUrl: mirror,
            sigilFallbackUrl: negative,
          },
          {
            level: 1,
            title: "Brave",
            minStanding: null,
            maxStanding: null,
            perks: null,
            sigilUrl: mirror,
            sigilFallbackUrl: "https://browse.wf/Lotus/Other.png",
          },
        ],
        tradeIns: [{ ...item, iconUrl: armour, iconFallbackUrl: null }],
        tradeInsCappedByDailyLimit: false,
        offerings: [],
      },
    ],
    vendors: [],
  };
  const [entry] = withBundledArt(data).syndicates;
  expect(entry.ranks[0]).toMatchObject({
    sigilUrl: BUNDLED_WIKI_ART[negative],
    sigilFallbackUrl: null,
  });
  expect(entry.ranks[1]).toBe(data.syndicates[0].ranks[1]);
  expect(entry.tradeIns[0]).toMatchObject({
    iconUrl: BUNDLED_WIKI_ART[armour],
    iconFallbackUrl: null,
  });
});

it("covers every rank sigil and pack the mirror lacks in the real wiki data", async () => {
  const wiki = withBundledArt(await realWiki());
  const local = new Set(Object.values(BUNDLED_WIKI_ART));
  const ranks = (tag: string) => wiki.syndicates.find((s) => s.tag === tag)!.ranks;
  for (const tag of ["KahlSyndicate", "NightcapJournalSyndicate", "ZarimanSyndicate"]) {
    for (const rank of ranks(tag)) expect(local.has(rank.sigilUrl!), tag + rank.level).toBe(true);
  }
  for (const rank of ranks("RedVeilSyndicate").filter((r) => r.level < 0)) {
    expect(local.has(rank.sigilUrl!)).toBe(true);
  }
  const armourSets = wiki.syndicates
    .flatMap((s) => s.offerings)
    .filter((o) => /\/SyndicateArmorPack/.test(o.itemType));
  expect(armourSets).toHaveLength(8);
  for (const set of armourSets) expect(local.has(set.iconUrl!), set.name).toBe(true);
  const vendorItems = wiki.vendors.flatMap((v) => v.groups.flatMap((g) => g.items));
  const peely = vendorItems.filter((i) => i.itemType.includes("/1999StickersPack"));
  expect(peely).toHaveLength(3);
  for (const pack of peely) expect(local.has(pack.iconUrl!)).toBe(true);
  // Every bundled image is used, so none lingers after DE drops an item.
  const used = new Set(
    [
      ...wiki.syndicates.flatMap((s) => [
        ...s.ranks.map((r) => r.sigilUrl),
        ...s.offerings.map((o) => o.iconUrl),
        ...s.tradeIns.map((t) => t.iconUrl),
      ]),
      ...vendorItems.map((i) => i.iconUrl),
    ].filter((url) => url && local.has(url)),
  );
  expect(used.size).toBe(local.size);
});
