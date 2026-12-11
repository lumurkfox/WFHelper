// Typed shim over the generated table (scripts/syndicates/build-syndicate-ranks.mjs
// writes the JSON; source is DE's PublicExport ExportSyndicates).
import data from "./syndicateRanks.json";
import type { SyndicateMeta } from "../../config/shared/syndicateTypes.js";
import { withCommunitySyndicates } from "./syndicateCommunity.js";

/** DE's table, with community entries for syndicates it does not list yet. */
export const SYNDICATE_RANKS = withCommunitySyndicates(data.syndicates as SyndicateMeta[]);
