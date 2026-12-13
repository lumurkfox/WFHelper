<script lang="ts">
  import {
    itemImageFirstSource,
    shouldRetryItemImageFallback,
    shouldStartWithItemImageFallback,
  } from "../lib/inventory/cardImage.js";
  import { clearPlaceholderIcon, reportPlaceholderIcon } from "../stores/devMode.js";
  import { tr } from "../lib/i18n.js";
  import { deImageFallbacks } from "../lib/deImageFallback.js";

  export let src: string | null = null;
  export let alt = "";
  // The dev icon audit joins on English names; alt follows the game language.
  export let auditKey: string | null = null;
  export let cls = "item-img";
  // Second-chance source (e.g. DE artwork when the mirrored WFM thumb 404s).
  export let fallbackSrc: string | null = null;

  let lastSrc: string | null = null;
  let lastFailedFallback: string | null = null;
  let failed = false;
  let useFormaFallback = false;
  let useFallbackSrc = false;

  const imageBase = "h-auto w-auto object-contain [image-rendering:auto]";
  const placeholderBase = "flex h-12 w-12 items-center justify-center text-text-muted opacity-30";
  const placeholderIconBase = "h-full w-full";

  $: formaSrc = itemImageFirstSource(null, alt);
  $: firstSrc = itemImageFirstSource(src, alt);
  $: if (src !== lastSrc) {
    // eslint-disable-next-line no-useless-assignment -- guard: lastSrc prevents re-firing until src changes again
    lastSrc = src;
    lastFailedFallback = null;
    failed = false;
    useFormaFallback = false;
    useFallbackSrc = false;
  }
  // A caller's own fallback wins; otherwise DE's copy of an item texture the mirror lacks.
  $: secondSrc = fallbackSrc ?? (src ? ($deImageFallbacks.get(src) ?? null) : null);
  $: if (
    shouldStartWithItemImageFallback(firstSrc, secondSrc, failed, useFallbackSrc) ||
    shouldRetryItemImageFallback(failed, src, secondSrc, lastFailedFallback)
  ) {
    useFallbackSrc = true;
    failed = false;
    const key = auditKey || alt;
    if (key) clearPlaceholderIcon(key);
  }
  $: effectiveSrc = useFallbackSrc ? secondSrc : useFormaFallback ? formaSrc : firstSrc;

  $: mergedImageClass = `${imageBase} ${cls}`.trim();
  $: mergedPlaceholderClass = `${placeholderBase} ${cls}`.trim();

  function onError(event: Event): void {
    const img = event.currentTarget as HTMLImageElement | null;
    if (
      formaSrc &&
      !useFormaFallback &&
      !useFallbackSrc &&
      img &&
      !img.src.endsWith("Forma.webp")
    ) {
      useFormaFallback = true;
      failed = false;
      return;
    }
    if (secondSrc && !useFallbackSrc && secondSrc !== src) {
      useFallbackSrc = true;
      return;
    }

    if (useFallbackSrc) lastFailedFallback = secondSrc;
    failed = true;
    const key = auditKey || alt;
    if (key) reportPlaceholderIcon(key);
  }
</script>

{#if effectiveSrc && !failed}
  <img class={mergedImageClass} src={effectiveSrc} {alt} loading="lazy" on:error={onError} />
{:else}
  <div class={mergedPlaceholderClass} title={$tr("common.noImageAvailable")}>
    <svg
      class={placeholderIconBase}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1"
    >
      <rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="3 2.5" />
      <path d="M9.6 9.9a2.4 2.4 0 1 1 3.3 2.2c-.6.25-.9.6-.9 1.2v.45" />
      <circle cx="12" cy="16.4" r="0.4" fill="currentColor" />
    </svg>
  </div>
{/if}
