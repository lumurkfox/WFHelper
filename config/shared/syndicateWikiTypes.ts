export type SyndicateWikiKind = "aligned" | "openWorld" | "other" | "rankless" | "milestone";

export interface SyndicateWikiRank {
  /** DE rank, including negative levels. */
  level: number;
  /** Localized rank name. */
  title: string;
  /** Absolute standing floor, absent for milestones. */
  minStanding: number | null;
  /** Absolute standing ceiling, absent for milestones. */
  maxStanding: number | null;
  /** Localized rank description. */
  perks: string | null;
  /** Rank sigil on the WFHelper icon mirror. */
  sigilUrl: string | null;
  /** Raw browse.wf sigil, for when the mirror has not got it yet. */
  sigilFallbackUrl: string | null;
}

export interface SyndicateTradeIn {
  /** Inventory item path. */
  itemType: string;
  /** Localized item label. */
  name: string;
  /** Item database artwork. */
  iconUrl: string | null;
  /** Raw upstream icon for when the mirror lacks it, or null when absent or equal to iconUrl. */
  iconFallbackUrl: string | null;
  /** Standing earned per item. */
  standing: number;
}

export type SyndicateOfferingCategory =
  | "mods"
  | "arcanes"
  | "weapons"
  | "blueprints"
  | "cosmetics"
  | "gear"
  | "resources"
  | "other";

export interface SyndicateOffering {
  /** Original DE store path. */
  storeItem: string;
  /** Base item path with the store wrapper removed. */
  itemType: string;
  /** Localized item label. */
  name: string;
  /** Item database artwork. */
  iconUrl: string | null;
  /** Raw upstream icon for when the mirror lacks it, or null when absent or equal to iconUrl. */
  iconFallbackUrl: string | null;
  /** Offering filter group. */
  category: SyndicateOfferingCategory;
  /** Standing spent per purchase. */
  standingCost: number;
  /** Credits spent per purchase. */
  creditsCost: number;
  /** Minimum rank, null for unrestricted purchases. */
  requiredRank: number | null;
}

export interface SyndicateWikiEntry {
  /** Inventory affiliation tag. */
  tag: string;
  /** Localized syndicate name. */
  name: string;
  /** Localized syndicate introduction. */
  description: string | null;
  /** Progression and daily pool rules. */
  kind: SyndicateWikiKind;
  /** Accent in CSS hex notation. */
  colour: string | null;
  /** Background in CSS hex notation. */
  backgroundColour: string | null;
  /** Original DE syndicate sigil path. */
  iconPath: string | null;
  /** DE's standing pool suffix, falling back to the planner's pool for syndicates absent from DE's export. */
  dailyBin: string | null;
  /** Inventory key holding today's remaining standing allowance. */
  dailyField: string | null;
  /** English wiki article title. */
  wikiPage: string;
  /** Whether the rank table comes from community research. */
  community: boolean;
  /** Rank ladder in ascending order. */
  ranks: SyndicateWikiRank[];
  /** Items accepted for standing. */
  tradeIns: SyndicateTradeIn[];
  /** Whether trade-ins spend the daily allowance. */
  tradeInsCappedByDailyLimit: boolean;
  /** Static purchases listed by DE. */
  offerings: SyndicateOffering[];
}

export type VendorCadence =
  | {
      /** Stock remains available without a reset. */
      kind: "static";
    }
  | {
      /** Stock or purchase limits refresh periodically. */
      kind: "rotating";
      /** Hours between resets. */
      periodHours: number;
      /** Known UTC boundary in ISO format, null when no countdown is verified. */
      anchor: string | null;
    };

export interface SyndicateVendorItem {
  /** Original DE store path. */
  storeItem: string;
  /** Base inventory path. */
  itemType: string;
  /** Localized item label. */
  name: string;
  /** Item database artwork. */
  iconUrl: string | null;
  /** Raw upstream icon for when the mirror lacks it, or null when absent or equal to iconUrl. */
  iconFallbackUrl: string | null;
  /** Units received per purchase. */
  quantity: number;
  /** Fixed costs only, since random price ranges depend on live stock. */
  prices: {
    /** Base currency path. */
    itemType: string;
    /** Localized currency label. */
    name: string;
    /** Currency artwork. */
    iconUrl: string | null;
    /** Raw upstream icon for when the mirror lacks it, or null when absent or equal to iconUrl. */
    iconFallbackUrl: string | null;
    /** Units spent per purchase. */
    count: number;
  }[];
  /** Standing spent per purchase, if applicable. */
  standingCost: number | null;
  /** Minimum syndicate rank, if restricted. */
  requiredRank: number | null;
  /** Purchases allowed before reset, if limited. */
  purchaseLimit: number | null;
}

export interface SyndicateVendorGroup {
  /** Stable identifier within the manifest. */
  id: string;
  /** Refresh schedule shared by these offers. */
  cadence: VendorCadence;
  /** Number shown together, null when the export leaves the split unknown. */
  offeredPerCycle: number | null;
  /** All possible offers in this group. */
  items: SyndicateVendorItem[];
  /** Offers DE reported on sale this rotation, absent without a live answer. */
  live?: {
    /** When this stock leaves, in ISO format. */
    until: string;
    /** Store paths of the offers on sale. */
    storeItems: string[];
  };
}

export interface SyndicateVendor {
  /** Vendor manifest identifier. */
  id: string;
  /** Localized vendor name with an English fallback. */
  name: string;
  /** Associated affiliation, if any. */
  syndicateTag: string | null;
  /** Whether DE's vendor endpoint supplied this rotation's timing and stock. */
  live: boolean;
  /** Possible stock grouped by refresh schedule. */
  groups: SyndicateVendorGroup[];
}

export interface SyndicateWikiData {
  /** Game language used for display strings. */
  locale: string;
  /** Syndicates in overview order. */
  syndicates: SyndicateWikiEntry[];
  /** Vendor pools supplied separately from static offerings. */
  vendors: SyndicateVendor[];
}
