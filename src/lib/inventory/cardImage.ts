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

/** The first source ItemImage tries; null means it draws the "?" placeholder. */
export function itemImageFirstSource(src: string | null | undefined, alt: string): string | null {
  return src || (/\bforma\b/i.test(alt) ? FORMA_ICON_URL : null);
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

/** True when the card shows the "?" placeholder: no source at all, or every
 *  fallback failed at runtime (placeholderNames, keyed by auditKey). */
export function inventoryCardShowsPlaceholder(
  item: CardImageItem,
  placeholderNames: ReadonlySet<string>,
): boolean {
  const image = inventoryCardImage(item);
  return (
    itemImageFirstSource(image.src, image.alt) === null || placeholderNames.has(image.auditKey)
  );
}
