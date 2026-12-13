<script lang="ts">
  import { locale, tr } from "../../lib/i18n.js";
  import { formatNumber } from "../../lib/format.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import ThemedPanel from "../ThemedPanel.svelte";
  import SyndicateSummary from "./SyndicateSummary.svelte";
  import { syndicateGoals } from "../../stores/syndicateGoals.js";

  let {
    card,
    resetIn,
    onOpen,
  }: {
    card: SyndicateCard;
    resetIn: string;
    onOpen: (tag: string) => void;
  } = $props();
</script>

<article data-syndicate-card={card.tag} class="relative min-w-0" style:--syndicate={card.colour}>
  <ThemedPanel
    className="flex h-full flex-col gap-3 border-l-[3px] border-l-[color:var(--syndicate)] p-4 text-sm text-text-secondary tabular-nums [overflow-wrap:anywhere]"
  >
    <SyndicateSummary {card} {resetIn} size={48}>
      <h3 class="m-0 text-base font-semibold text-text-heading">
        <button type="button" class="card-button" onclick={() => onOpen(card.tag)}
          >{card.name}</button
        >
        {#if $syndicateGoals[card.tag] != null}
          <span
            data-syndicate-has-goal
            class="ml-1 rounded bg-bg-surface px-1.5 py-0.5 text-xs text-accent"
            >{$tr("syndicates.target")} {formatNumber($syndicateGoals[card.tag], $locale)}</span
          >
        {/if}
      </h3>
    </SyndicateSummary>
  </ThemedPanel>
</article>

<style>
  .card-button {
    background: transparent;
    border: 0;
    color: inherit;
    font: inherit;
    padding: 0;
    text-align: start;
  }
  .card-button::after {
    content: "";
    position: absolute;
    inset: 0;
    cursor: pointer;
    border-radius: var(--radius-lg);
  }
  .card-button:is(:hover, :focus-visible)::after {
    outline: 2px solid var(--accent);
  }
</style>
