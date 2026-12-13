<script lang="ts">
  import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
  import { tr } from "../../lib/i18n.js";
  import { alignmentOf, type dailyCapInfo } from "../../lib/syndicates/detail.js";
  import { buildSyndicateCard, type SyndicateCard } from "../../lib/syndicates/overview.js";
  import { syndicateWiki } from "../../stores/syndicateWiki.js";
  import ThemedPanel from "../ThemedPanel.svelte";
  import WikiButton from "../WikiButton.svelte";
  import SyndicateSummary from "./SyndicateSummary.svelte";
  import SyndicateSigil from "./SyndicateSigil.svelte";

  let {
    entry,
    card,
    resetIn,
    daily,
  }: {
    entry: SyndicateWikiEntry;
    card: SyndicateCard;
    resetIn: string;
    daily: ReturnType<typeof dailyCapInfo>;
  } = $props();

  const relationTypes = ["allied", "opposed", "enemy"] as const;
  const relations = $derived(alignmentOf(entry.tag));
  const summary = $derived.by(() => {
    // Render the full description here instead of the grid's single-line preview.
    const status =
      card.kind === "wiki" || card.kind === "notJoined" ? { ...card, description: null } : card;
    if (!daily?.shared || daily.cap === null || daily.remaining === null) return status;
    return {
      ...status,
      daily: { cap: daily.cap, remaining: daily.remaining, spent: daily.remaining === 0 },
    };
  });
</script>

<ThemedPanel className="overflow-hidden">
  <div
    data-syndicate-header
    class="flex flex-col gap-3 p-4 text-sm text-text-secondary tabular-nums [overflow-wrap:anywhere]"
    style:background={`linear-gradient(110deg, color-mix(in srgb, ${card.colour} 13%, transparent), transparent 75%)`}
  >
    <SyndicateSummary card={summary} {resetIn} size={72} detail>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 class="m-0 text-xl font-semibold text-text-heading">
          {card.name}
        </h2>
        <span class="rounded bg-[var(--ui-control-bg)] px-2 py-1 text-xs"
          >{$tr(`syndicates.kind.${entry.kind}`)}</span
        >
        {#if relations}
          {#each relationTypes as relation}
            {@const related = $syndicateWiki.data?.syndicates.find(
              (other) => other.tag === relations[relation],
            )}
            {#if related}
              {@const label = $tr(`syndicates.${relation}`, { name: related.name })}
              <span
                role="img"
                aria-label={label}
                title={label}
                data-syndicate-ally={relation === "allied" ? related.tag : undefined}
                data-syndicate-opposed={relation === "opposed" ? related.tag : undefined}
                data-syndicate-enemy={relation === "enemy" ? related.tag : undefined}
                class="inline-flex items-center gap-1 font-semibold"
                class:text-success={relation === "allied"}
                class:text-danger={relation !== "allied"}
              >
                {relation === "allied" ? "+" : "−"}
                <SyndicateSigil card={buildSyndicateCard(related, null, 0)} size={24} />
              </span>
            {/if}
          {/each}
        {/if}
        <WikiButton fallbackName={entry.wikiPage} />
      </div>
      {#if entry.description}<p class="my-1 max-w-prose leading-relaxed">
          {entry.description}
        </p>{/if}
    </SyndicateSummary>
  </div>
</ThemedPanel>
