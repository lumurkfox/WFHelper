<script lang="ts">
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";

  let {
    card,
    size,
  }: {
    card: Pick<SyndicateCard, "sigilUrl" | "colour" | "backgroundColour" | "monogram">;
    size: number;
  } = $props();

  let loaded = $state<string | null>(null);
  const url = $derived(card.sigilUrl);
  $effect(() => {
    loaded = null;
    if (!url) return;
    const image = new Image();
    const src = url;
    image.onload = () => (loaded = src);
    image.onerror = () => (loaded = null);
    image.src = src;
    return () => {
      image.onload = image.onerror = null;
    };
  });
</script>

<span
  data-syndicate-sigil
  aria-hidden="true"
  class="grid shrink-0 place-items-center rounded-[var(--radius-md)] font-semibold"
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{size * 0.4}px"
  style:background-color={card.backgroundColour}
  style:color={card.colour}
>
  {#if url && loaded === url}
    <span class="glyph" style:--sigil={'url("' + url + '")'}></span>
  {:else}
    <span data-sigil-fallback>{card.monogram}</span>
  {/if}
</span>

<style>
  .glyph {
    width: 85%;
    height: 85%;
    background-color: currentColor;
    -webkit-mask-image: var(--sigil);
    mask-image: var(--sigil);
    mask-size: contain;
    mask-position: center;
    mask-repeat: no-repeat;
  }
</style>
