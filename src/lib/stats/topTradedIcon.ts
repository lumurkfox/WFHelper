import { deTextureUrl } from "../../../config/shared/deTextureUrl.js";
import type { ItemDbLookup } from "../../types/ipc.js";

/** Prefer DE's current texture for missing market thumbnails, preserving framed wiki cards. */
export function topTradedIconFallback(key: string | null, itemDb: ItemDbLookup): string | null {
  const entry = key === null ? null : itemDb[key];
  if (entry?.deTexture && !entry.cardArt) return deTextureUrl(entry.deTexture);
  return entry?.imageUrl ?? null;
}
