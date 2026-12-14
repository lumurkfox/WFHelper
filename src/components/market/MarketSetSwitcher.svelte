<script lang="ts">
  import ItemImage from "../ItemImage.svelte";
  import { tr, type Translator } from "../../lib/i18n.js";
  import type { SetChip } from "../../lib/wfm/itemSet.js";

  export let chips: SetChip[];
  export let selectedSlug: string;
  export let onSelect: (slug: string) => void;

  function chipTitle(chip: SetChip, t: Translator): string {
    const parts = [chip.fullLabel];
    if (chip.quantityInSet > 1) parts.push(t("browse.set.perSet", { count: chip.quantityInSet }));
    if (chip.owned > 0) parts.push(t("browse.owned", { count: chip.owned }));
    return parts.join(" · ");
  }
</script>

<div
  class="flex w-full flex-wrap items-center gap-1.5 border-t border-border pt-3"
  role="group"
  aria-label={$tr("browse.set.label")}
  data-browse-set-switcher
>
  {#each chips as chip (chip.slug)}
    {@const active = chip.slug === selectedSlug}
    <button
      type="button"
      class="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border py-1 pl-1 pr-2.5 text-sm {active
        ? 'border-accent/50 bg-accent-glow text-accent'
        : 'border-border bg-bg-soft text-text-secondary hover:border-accent/30 hover:text-text-primary'}"
      aria-pressed={active}
      aria-label={chipTitle(chip, $tr)}
      title={chipTitle(chip, $tr)}
      data-set-member={chip.slug}
      on:click={() => {
        if (!active) onSelect(chip.slug);
      }}
    >
      <span
        class="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-surface-card"
        aria-hidden="true"
      >
        <ItemImage
          src={chip.thumb}
          fallbackSrc={chip.fallbackSrc}
          alt=""
          cls="max-h-full max-w-full"
        />
      </span>
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
        >{chip.isRoot ? $tr("browse.set.whole") : chip.label}</span
      >
      {#if chip.quantityInSet > 1}
        <span class="shrink-0 text-xs text-text-muted" aria-hidden="true"
          >×{chip.quantityInSet}</span
        >
      {/if}
      {#if chip.owned > 0}
        <span
          class="shrink-0 rounded px-1 text-[0.7rem] font-semibold leading-4 {chip.owned >=
          chip.quantityInSet
            ? 'bg-success/15 text-success'
            : 'bg-bg-surface text-text-secondary'}"
          aria-hidden="true">{chip.owned}</span
        >
      {/if}
    </button>
  {/each}
</div>
