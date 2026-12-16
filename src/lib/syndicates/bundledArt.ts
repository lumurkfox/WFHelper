import type { SyndicateWikiData } from "../../../config/shared/syndicateWikiTypes.js";

const BROWSE_WF = "https://browse.wf";

// The icon mirror has none of these yet, so the wiki would lean on browse.wf.
// Copies of DE's art from that host, downscaled to 128px like the syndicate sigils.
const BUNDLED_PATHS = [
  "/Lotus/Interface/Icons/Syndicates/SyndicateNegativeRank1.png",
  "/Lotus/Interface/Icons/Syndicates/SyndicateNegativeRank2.png",
  "/Lotus/Interface/Icons/Syndicates/FactionKahlLevel1.png",
  "/Lotus/Interface/Icons/Syndicates/FactionKahlLevel2.png",
  "/Lotus/Interface/Icons/Syndicates/FactionKahlLevel3.png",
  "/Lotus/Interface/Icons/Syndicates/FactionKahlLevel4.png",
  "/Lotus/Interface/Icons/Syndicates/FactionKahlLevel5.png",
  "/Lotus/Interface/Icons/Syndicates/FactionNightcapLevel1.png",
  "/Lotus/Interface/Icons/Syndicates/FactionNightcapLevel2.png",
  "/Lotus/Interface/Icons/Syndicates/FactionNightcapLevel3.png",
  "/Lotus/Interface/Icons/Syndicates/FactionNightcapLevel4.png",
  "/Lotus/Interface/Icons/Syndicates/FactionNightcapLevel5.png",
  "/Lotus/Interface/Icons/Syndicates/Zariman/ZarimanSyndicateRankA.png",
  "/Lotus/Interface/Icons/Syndicates/Zariman/ZarimanSyndicateRankB.png",
  "/Lotus/Interface/Icons/Syndicates/Zariman/ZarimanSyndicateRankC.png",
  "/Lotus/Interface/Icons/Syndicates/Zariman/ZarimanSyndicateRankD.png",
  "/Lotus/Interface/Icons/Syndicates/Zariman/ZarimanSyndicateRankE.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackAH.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackCS.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackNL.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackOstron.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackPS.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackRV.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackSM.png",
  "/Lotus/Interface/Icons/StoreIcons/MarketBundles/CosmeticBundles/Armour/SyndicateArmourPackSolaris.png",
  "/Lotus/Interface/Icons/StoreIcons/Pickups/VoidProjectionRandom.png",
  "/Lotus/Interface/Icons/StoreIcons/Resources/1999Wf/StickerPack.png",
] as const;

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1, -".png".length);
}

export const BUNDLED_WIKI_ART: Readonly<Record<string, string>> = Object.fromEntries(
  BUNDLED_PATHS.map((path) => [
    BROWSE_WF + path,
    new URL(`../../../assets/syndicates/art/${fileName(path)}.png`, import.meta.url).href,
  ]),
);

/** The bundled copy of an image when either URL names its browse.wf source. */
function bundledFor(url: string | null, fallback: string | null): string | null {
  for (const candidate of [fallback, url]) {
    if (candidate && Object.prototype.hasOwnProperty.call(BUNDLED_WIKI_ART, candidate)) {
      return BUNDLED_WIKI_ART[candidate];
    }
  }
  return null;
}

function withIcon<T extends { iconUrl: string | null; iconFallbackUrl: string | null }>(row: T): T {
  const local = bundledFor(row.iconUrl, row.iconFallbackUrl);
  return local ? { ...row, iconUrl: local, iconFallbackUrl: null } : row;
}

/** Swap mirror and browse.wf URLs for the bundled copies where the app ships one. */
export function withBundledArt(data: SyndicateWikiData): SyndicateWikiData {
  return {
    ...data,
    syndicates: data.syndicates.map((entry) => ({
      ...entry,
      ranks: entry.ranks.map((rank) => {
        const local = bundledFor(rank.sigilUrl, rank.sigilFallbackUrl);
        return local ? { ...rank, sigilUrl: local, sigilFallbackUrl: null } : rank;
      }),
      tradeIns: entry.tradeIns.map(withIcon),
      offerings: entry.offerings.map(withIcon),
    })),
    vendors: data.vendors.map((vendor) => ({
      ...vendor,
      groups: vendor.groups.map((group) => ({
        ...group,
        items: group.items.map((item) => ({
          ...withIcon(item),
          prices: item.prices.map(withIcon),
        })),
      })),
    })),
  };
}
