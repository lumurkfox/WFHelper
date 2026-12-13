import { FORMA_ICON_URL } from "../assetUrls.js";
import type { InventoryViewItem } from "../inventoryMarket.js";
import { itemLabel } from "../itemLabel.js";

type CardImageItem = Pick<
  InventoryViewItem,
  "displayImageUrl" | "imageUrl" | "name" | "displayName"
>;

interface CardImageProps {
  src: string | null;
  fallbackSrc: string | null;
  alt: string;
  auditKey: string;
}

/** The first source ItemImage tries before a caller or store fallback. */
export function itemImageFirstSource(src: string | null | undefined, alt: string): string | null {
  return src || (/\bforma\b/i.test(alt) ? FORMA_ICON_URL : null);
}

/** Start with the fallback when there is no first source to emit an error. */
export function shouldStartWithItemImageFallback(
  firstSrc: string | null,
  secondSrc: string | null,
  failed: boolean,
  useFallbackSrc: boolean,
): boolean {
  return firstSrc === null && !!secondSrc && !failed && !useFallbackSrc;
}

/** True when a fallback that arrived after the image failed (its store was still
 *  loading) is worth one try: new, not the failed source, not already failed. */
export function shouldRetryItemImageFallback(
  failed: boolean,
  src: string | null,
  secondSrc: string | null,
  lastFailedFallback: string | null,
): boolean {
  return failed && !!secondSrc && secondSrc !== src && secondSrc !== lastFailedFallback;
}

/** ItemImage props for an inventory card or list row. The missing-icon filter
 *  reads the same props, so it cannot drift from what the card draws. */
export function inventoryCardImage(item: CardImageItem): CardImageProps {
  return {
    src: item.displayImageUrl,
    fallbackSrc: item.imageUrl !== item.displayImageUrl ? item.imageUrl : null,
    alt: itemLabel(item),
    auditKey: item.name,
  };
}

/** True when the card has neither a first source nor a fallback source, or
 *  shows a runtime placeholder recorded in placeholderNames by auditKey. */
export function inventoryCardShowsPlaceholder(
  item: CardImageItem,
  placeholderNames: ReadonlySet<string>,
): boolean {
  const image = inventoryCardImage(item);
  return (
    (itemImageFirstSource(image.src, image.alt) === null && !image.fallbackSrc) ||
    placeholderNames.has(image.auditKey)
  );
}
