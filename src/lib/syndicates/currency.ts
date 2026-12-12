import type { SyndicateMeta } from "../../../config/shared/syndicateTypes.js";

/** DE ships no icon for Bits as a currency; its single-Bit Orbiter decoration
 *  is the same coin the Fornax sacrifice screen shows. */
export const FORNAX_BIT_ITEM = "/Lotus/Types/Items/ShipDecos/TauFornax/PortauPokerChipCommon";

interface CostCurrency {
  /** Value for data-item-tile, so e2e can tell the two apart. */
  tileKey: "credits" | "bits";
  labelKey: "common.credits" | "syndicates.bits";
  /** Item whose database icon stands for the currency; null means the bundled
   *  credits icon. */
  iconItemType: string | null;
}

/** How a syndicate's credit cost is labelled. The balance is always
 *  RegularCredits; only the name and the coin change. */
export function costCurrency(meta: Pick<SyndicateMeta, "costCurrency">): CostCurrency {
  if (meta.costCurrency === "bits") {
    return { tileKey: "bits", labelKey: "syndicates.bits", iconItemType: FORNAX_BIT_ITEM };
  }
  return { tileKey: "credits", labelKey: "common.credits", iconItemType: null };
}
