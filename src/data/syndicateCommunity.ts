// Syndicates DE's export does not list yet, hand-entered from the community wiki.
// The generated table wins as soon as it carries the same tag, so an entry here
// is dropped once the package catches up.
import type { SyndicateMeta, SyndicateSacrificeItem } from "../../config/shared/syndicateTypes.js";

function item(itemType: string, count: number, name: string): SyndicateSacrificeItem {
  return { itemType, count, name };
}

/** Hand-entered rows must say what the game calls their credit cost: a new
 *  region can rename it (Fornax says Bits), and nothing generated catches that. */
type CommunitySyndicate = SyndicateMeta & Required<Pick<SyndicateMeta, "costCurrency">>;

const FORNAX = "/Lotus/Types/Gameplay/TauFornax/Resources/";
const HIGH_MOON = "/Lotus/Types/Gameplay/TauHighMoon/Pickups/";
const DISTILLED_LASHALI = "/Lotus/Types/Gameplay/TauPerita/Resources/TauPeritaResourceUncommon";

const COMMUNITY_SYNDICATES: readonly CommunitySyndicate[] = [
  /** Source: https://wiki.warframe.com/w/Fornax_Alliance (revision 2829744, edited
   *  2026-12-11). Item ids are DE's live ExportResources entries for those names.
   *  The game and the wiki both label the credit cost "Bits", and the wiki links
   *  that label to its Credits page; DE's export calls Bits "currency on Fornax".
   *  Ranks 1-4 therefore ship it as `credits`, and `costCurrency` makes the
   *  planner show it the way the game does. Rank 5 carries no cost
   *  and is flagged `costUnknown` until the wiki or DE confirms it (the wiki marks
   *  those figures as placeholders).
   *  The wiki lists standing within each rank ("0 to 44,000"); the inventory
   *  counts it cumulatively, so the thresholds below are those widths stacked on
   *  the 5,000 Neutral band. They land on the same ladder as every open-world
   *  syndicate in DE's export. The daily pool field is spelled as the live
   *  inventory spells it (lower-case f). */
  {
    tag: "TauFornaxSyndicate",
    name: "Fornax Alliance",
    wikiPage: "Fornax Alliance",
    kind: "openWorld",
    dailyBin: "TAUFORNAX",
    dailyField: "DailyAffiliationTaufornax",
    costCurrency: "bits",
    titles: [
      {
        level: 1,
        name: "Curiosity",
        minStanding: 5000,
        maxStanding: 27000,
        sacrifice: {
          credits: 10000,
          items: [
            item(`${FORNAX}TauFornaxDogTagJoker`, 1, "Fornax Alliance Joker Card"),
            item(`${FORNAX}TauFornaxResourceSentientVitalizer`, 300, "Sentient Vitalizer"),
            item(`${FORNAX}TauFornaxResourceChips`, 10000, "Chips"),
          ],
        },
      },
      {
        level: 2,
        name: "Feature",
        minStanding: 27000,
        maxStanding: 71000,
        sacrifice: {
          credits: 25000,
          items: [
            item(`${FORNAX}TauFornaxDogTagJack`, 2, "Fornax Alliance Jack Card"),
            item(`${FORNAX}TauFornaxResourceLastbloomSignet`, 40, "Lastbloom Signet"),
            item(`${FORNAX}TauFornaxResourceChips`, 20000, "Chips"),
          ],
        },
      },
      {
        level: 3,
        name: "Headliner",
        minStanding: 71000,
        maxStanding: 141000,
        sacrifice: {
          credits: 50000,
          items: [
            item(`${FORNAX}TauFornaxDogTagQueen`, 3, "Fornax Alliance Queen Card"),
            item(`${FORNAX}TauFornaxResourceHydraulysticFluid`, 60, "Hydraulystic Fluid"),
            item(`${FORNAX}TauFornaxResourceChips`, 30000, "Chips"),
          ],
        },
      },
      {
        level: 4,
        name: "Celebrity",
        minStanding: 141000,
        maxStanding: 240000,
        sacrifice: {
          credits: 100000,
          items: [
            item(`${FORNAX}TauFornaxDogTagKing`, 4, "Fornax Alliance King Card"),
            item(`${FORNAX}TauFornaxResourceUniversalAmniotika`, 80, "Universal Amniotika"),
            item(`${FORNAX}TauFornaxResourceChips`, 40000, "Chips"),
          ],
        },
      },
      {
        level: 5,
        name: "Blockbuster",
        minStanding: 240000,
        maxStanding: 372000,
        costUnknown: true,
      },
    ],
  },
  /** Source: https://wiki.warframe.com/w/Cleaving_Glaive (revision 2830472,
   *  edited 2026-12-13, carries an UpdateMe notice). The wiki never names
   *  HighMoonSyndicate. A player reported this live inventory entry on Discord
   *  on 2026-12-12: `{ Tag: "HighMoonSyndicate", Standing: 99000, Title: 3 }`.
   *  We infer it is the Glaive by elimination (Update 45 adds two Tau syndicates
   *  and Fornax is TauFornaxSyndicate) and because DE's TauHighMoon namespace
   *  holds the Glaive's syndicate medallions.
   *  Item ids come from DE's live ExportResources (manifest entry
   *  ExportResources_en.json!00_caOBK2DVQxDnYmv-fT2d8Q, fetched 2026-12-12).
   *  The bundled warframe-public-export-plus does not carry them yet.
   *  As for Fornax, Bits are stored as `credits` and the wiki's per-rank standing
   *  widths stack on the 5,000 Neutral band. The wiki lists costs through rank 5.
   *  We infer DailyAffiliationGlaive from a live inventory because it was the
   *  only new pool besides DailyAffiliationTaufornax. DE data has yet to
   *  confirm the mapping. */
  {
    tag: "HighMoonSyndicate",
    name: "Cleaving Glaive",
    wikiPage: "Cleaving Glaive",
    kind: "openWorld",
    dailyBin: "HIGHMOON",
    dailyField: "DailyAffiliationGlaive",
    costCurrency: "bits",
    titles: [
      {
        level: 1,
        name: "Ancient Foe",
        minStanding: 5000,
        maxStanding: 27000,
        sacrifice: {
          credits: 10000,
          items: [
            item(`${HIGH_MOON}HMSyndicateMedallionA`, 1, "Coleoptera Lashalus"),
            item(`${HIGH_MOON}HMSyndicateMedallionB`, 1, "Coprophage Feaster"),
          ],
        },
      },
      {
        level: 2,
        name: "Distrusted",
        minStanding: 27000,
        maxStanding: 71000,
        sacrifice: {
          credits: 25000,
          items: [
            item(`${HIGH_MOON}HMSyndicateMedallionC`, 1, "Blattodea Skitter"),
            item(DISTILLED_LASHALI, 20, "Distilled Lashali"),
          ],
        },
      },
      {
        level: 3,
        name: "Tolerated",
        minStanding: 71000,
        maxStanding: 141000,
        sacrifice: {
          credits: 50000,
          items: [
            item(`${HIGH_MOON}HMSyndicateMedallionB`, 2, "Coprophage Feaster"),
            item(`${HIGH_MOON}HMSyndicateMedallionC`, 1, "Blattodea Skitter"),
            item(`${HIGH_MOON}HMSyndicateMedallionD`, 1, "Mantodea Imperatrix"),
          ],
        },
      },
      {
        level: 4,
        name: "Sump-Killer",
        minStanding: 141000,
        maxStanding: 240000,
        sacrifice: {
          credits: 100000,
          items: [
            item(`${HIGH_MOON}HMSyndicateMedallionD`, 2, "Mantodea Imperatrix"),
            item(`${HIGH_MOON}HMSyndicateMedallionE`, 2, "Apexis Gouger"),
            item(`${HIGH_MOON}HMSyndicateMedallionF`, 1, "Vespidae Lashalus"),
            item(DISTILLED_LASHALI, 50, "Distilled Lashali"),
          ],
        },
      },
      {
        level: 5,
        name: "Glaive-Friend",
        minStanding: 240000,
        maxStanding: 372000,
        sacrifice: {
          credits: 200000,
          items: [
            item(`${HIGH_MOON}HMSyndicateMedallionA`, 1, "Coleoptera Lashalus"),
            item(`${HIGH_MOON}HMSyndicateMedallionB`, 1, "Coprophage Feaster"),
            item(`${HIGH_MOON}HMSyndicateMedallionC`, 1, "Blattodea Skitter"),
            item(`${HIGH_MOON}HMSyndicateMedallionD`, 1, "Mantodea Imperatrix"),
            item(`${HIGH_MOON}HMSyndicateMedallionE`, 1, "Apexis Gouger"),
            item(`${HIGH_MOON}HMSyndicateMedallionF`, 1, "Vespidae Lashalus"),
            item(DISTILLED_LASHALI, 75, "Distilled Lashali"),
          ],
        },
      },
    ],
  },
];

/** The generated table plus every community entry whose tag it does not carry. */
export function withCommunitySyndicates(
  generated: readonly SyndicateMeta[],
  community: readonly SyndicateMeta[] = COMMUNITY_SYNDICATES,
): SyndicateMeta[] {
  const known = new Set(generated.map((meta) => meta.tag));
  return [...generated, ...community.filter((meta) => !known.has(meta.tag))];
}
