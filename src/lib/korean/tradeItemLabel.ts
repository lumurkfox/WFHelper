// Trade history stores the English name, the warframe.market join key. Show it in
// the game language, as every other item label does.

import { derived } from "svelte/store";

import {
  buildTradeNameIndex,
  localizedTradeItemName,
} from "../../../config/shared/korean/tradeNames.js";
import { effectiveGameLanguage } from "../gameLanguage.js";
import { itemDb } from "../../stores/data.js";

export const tradeItemLabel = derived(
  [itemDb, effectiveGameLanguage],
  ([$itemDb, $gameLanguage]) => {
    const index = buildTradeNameIndex($itemDb);
    // The era map is Korean, so only a Korean game language may use it.
    const koreanRelics = $gameLanguage === "ko";
    return (displayName: string): string =>
      localizedTradeItemName(displayName, index, koreanRelics);
  },
);
