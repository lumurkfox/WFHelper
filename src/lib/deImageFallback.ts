import { derived } from "svelte/store";

import { itemDb } from "../stores/data.js";
import type { ItemDbEntry } from "../types/inventory.js";

const DE_PUBLIC_EXPORT = "https://content.warframe.com/PublicExport";

/** Mirror URL -> DE's own copy of the texture, for icons the mirror has not caught up on. */
export function buildDeImageFallbacks(db: Record<string, ItemDbEntry>): Map<string, string> {
  const fallbacks = new Map<string, string>();
  for (const entry of Object.values(db)) {
    if (!entry.imageUrl || !entry.deTexture || fallbacks.has(entry.imageUrl)) continue;
    fallbacks.set(entry.imageUrl, DE_PUBLIC_EXPORT + encodeURI(entry.deTexture));
  }
  return fallbacks;
}

export const deImageFallbacks = derived(itemDb, buildDeImageFallbacks);
