<script lang="ts">
  import { CREDITS_ICON_URL } from "../../lib/assetUrls.js";
  import { formatNumber, formatOwnedNeeded } from "../../lib/format.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { send } from "../../lib/ipc.js";
  import { buildWikiUrl } from "../../lib/wikiUrl.js";
  import { buildParsedItemFromDb } from "../../lib/parsedItemFromDb.js";
  import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
  import { creditsRow } from "../../lib/syndicates/rankup.js";
  import {
    groupRanks,
    rankLadder,
    earningKey,
    isRankReached,
    paidCostText,
  } from "../../lib/syndicates/detail.js";
  import { simarisStatus } from "../../lib/syndicates/simaris.js";
  import { costCurrency } from "../../lib/syndicates/currency.js";
  import { displayRankTitle, type SyndicateCard } from "../../lib/syndicates/overview.js";
  import { SYNDICATE_RANKS } from "../../data/syndicateRanks.js";
  import { componentOwnership, inventoryData, itemDb } from "../../stores/data.js";
  import { activeItem } from "../../stores/modals.js";
  import { setSyndicateGoal, syndicateGoals } from "../../stores/syndicateGoals.js";
  import { syndicateWiki } from "../../stores/syndicateWiki.js";
  import ItemImage from "../ItemImage.svelte";
  import ItemTile from "../ItemTile.svelte";
  import ThemedButton from "../ThemedButton.svelte";
  import ThemedPanel from "../ThemedPanel.svelte";

  import SyndicatePlanner from "./SyndicatePlanner.svelte";

  let { entry, card }: { entry: SyndicateWikiEntry; card: SyndicateCard } = $props();
  const meta = $derived(SYNDICATE_RANKS.find((row) => row.tag === entry.tag));
  const inv = $derived($inventoryData);
  const db = $derived($itemDb);
  const owned = $derived($componentOwnership);
  const credits = $derived(creditsRow(0, inv));
  const current = $derived(card.kind === "ranked" || card.kind === "milestone" ? card.level : null);
  const goal = $derived($syndicateGoals[entry.tag]);
  const rows = $derived(rankLadder(entry, meta, inv, goal));
  const groups = $derived(groupRanks(rows, current));

  function costCount(needed: number, have: number | null): string {
    if (have === null) return formatNumber(needed, $locale);
    const pair = formatOwnedNeeded(have, needed, $locale);
    return pair.needed + "\n" + $tr("syndicates.haveAmount", { amount: pair.owned });
  }

  function currencyIcon(iconItemType: string | null): string | null {
    return iconItemType === null ? CREDITS_ICON_URL : (db[iconItemType]?.imageUrl ?? null);
  }

  function openItem(itemType: string): void {
    const entry = db[itemType];
    if (!entry) return;
    activeItem.set(buildParsedItemFromDb(itemType, entry, owned));
  }

  /** Sacrifice items the item database does not carry (fish parts, dog tags)
   *  still deserve a lookup, so their row links straight to the wiki. */
  function openWiki(name: string): void {
    send("open-external", buildWikiUrl(name));
  }
</script>

{#if entry.kind === "rankless"}
  <ThemedPanel className="p-4">
    <p class="m-0 text-sm text-text-secondary" data-syndicate-rankless>
      {$tr("syndicates.simarisBalance", { cap: simarisStatus(null).cap.toLocaleString($locale) })}
    </p>
  </ThemedPanel>
{:else}
  <div class="ranks-grid grid gap-4 text-sm text-text-secondary">
    <article data-syndicate-planner={entry.tag} aria-label={card.name}>
      {#snippet rankRows(list: typeof rows)}
        {#each list as { rank, threshold, step, planned, targetable } (rank.level)}
          {@const level = rank.level}
          {@const reached = isRankReached(level, current)}
          {@const title =
            level === 0
              ? $tr("syndicates.neutralRank")
              : displayRankTitle(rank.title, $syndicateWiki.data?.locale ?? $locale)}
          <li
            data-syndicate-rank={level}
            data-current={current === level ? true : undefined}
            aria-current={current === level ? "step" : undefined}
            data-syndicate-step={planned ? level : undefined}
            class="flex gap-3 border-l-2 data-[syndicate-step]:border-l-accent p-3 {current ===
            level
              ? 'border-l-accent bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]'
              : 'border-l-transparent'}"
          >
            <div class="flex w-10 shrink-0 flex-col items-center gap-1">
              {#if level !== 0}
                <ItemImage
                  src={rank.sigilUrl}
                  fallbackSrc={rank.sigilFallbackUrl}
                  alt={title}
                  cls="max-h-10 max-w-10"
                />
              {/if}
              {#if reached}
                <span aria-hidden="true" class="font-bold text-success">✓</span><span
                  class="sr-only">{$tr("syndicates.reached")}</span
                >
              {/if}
            </div>
            <div class="flex min-w-0 flex-1 flex-col gap-1">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h4 class="m-0 font-semibold {level < 0 ? 'text-danger' : 'text-text-heading'}">
                  {level === 0
                    ? title
                    : $tr("syndicates.rankTitle", { level: String(level), title })}
                </h4>
                {#if current === level}<span class="text-xs font-semibold text-accent"
                    >{$tr("syndicates.currentRank")}</span
                  >{/if}
                {#if threshold !== null}<span
                    class="text-xs tabular-nums {level < 0 ? 'text-danger' : 'text-text-muted'}"
                    >{level < 0
                      ? $tr("syndicates.reachedAt", {
                          value: threshold.toLocaleString($locale).replace("-", "−"),
                        })
                      : $tr("syndicates.standingToReach", {
                          amount: threshold.toLocaleString($locale),
                        })}</span
                  >{/if}
                {#if targetable}
                  <ThemedButton
                    className="ml-auto"
                    size="compact"
                    active={goal === level}
                    onClick={() => setSyndicateGoal(entry.tag, goal === level ? null : level)}
                  >
                    <span data-syndicate-goal={level}
                      >{$tr(
                        goal === level ? "syndicates.clearTarget" : "syndicates.setTarget",
                      )}</span
                    >
                    <span class="sr-only">{title}</span>
                  </ThemedButton>
                {/if}
              </div>
              {#if rank.perks}<p class="m-0 text-xs leading-relaxed">{rank.perks}</p>{/if}
              {#if step && meta}
                {#if planned && level === (current ?? 0) + 1}
                  <span class="text-xs text-accent">
                    {step.standingNeeded === 0
                      ? $tr("syndicates.readyToRankUp", { level: String(level) })
                      : $tr("syndicates.toNextRank", {
                          level: String(level),
                          amount: step.standingNeeded.toLocaleString($locale),
                        })}
                  </span>
                {/if}
                {#if reached && level > 0 && !step.costUnknown}
                  {@const items = paidCostText(step, $tr(costCurrency(meta).labelKey), db, $locale)}
                  {#if items !== null}
                    <p class="m-0 text-xs text-text-muted" data-syndicate-paid={level}>
                      {$tr("syndicates.paidCost", { items })}
                    </p>
                  {/if}
                {:else}
                  {#if step.initiation}<span class="text-xs text-warning"
                      >{$tr("syndicates.initiationIncluded")}</span
                    >{/if}
                  <div
                    class="rank-costs flex flex-wrap items-start gap-x-2 gap-y-2 whitespace-pre-line"
                  >
                    {#if step.costUnknown}
                      <span class="text-xs text-text-muted" data-step-cost-unknown>
                        {$tr("syndicates.costUnknown")}
                      </span>
                    {:else if step.credits > 0}
                      {@const currency = costCurrency(meta)}
                      <ItemTile
                        tileKey={currency.tileKey}
                        imageUrl={currencyIcon(currency.iconItemType)}
                        label={$tr(currency.labelKey)}
                        count={costCount(step.credits, credits.known ? credits.owned : null)}
                        enough={!credits.known || credits.owned >= step.credits}
                      />
                    {/if}
                    {#each step.items as item (item.itemType)}
                      {@const have = owned.get(item.itemType) ?? 0}
                      {@const label = db[item.itemType]?.displayName ?? item.name}
                      <ItemTile
                        tileKey={item.itemType}
                        imageUrl={db[item.itemType]?.imageUrl ?? null}
                        {label}
                        auditKey={item.name}
                        count={costCount(item.count, inv ? have : null)}
                        enough={!inv || have >= item.count}
                        missingKey={planned && have < item.count ? item.itemType : null}
                        onOpen={db[item.itemType]
                          ? () => openItem(item.itemType)
                          : () => openWiki(item.name)}
                      />
                    {/each}
                  </div>
                {/if}
              {/if}
            </div>
          </li>
        {/each}
      {/snippet}
      <ThemedPanel className="flex flex-col gap-2 p-3">
        {#if entry.kind === "milestone"}
          <p class="m-0">
            {$tr(entry.tag === "KahlSyndicate" ? "syndicates.kahlRanks" : earningKey(entry))}
          </p>
        {:else if !meta}
          <p>{$tr("syndicates.noCosts")}</p>
        {:else if !inv}
          <p class="m-0">{$tr("syndicates.plannerInventory")}</p>
        {:else}
          <h3 class="m-0 text-base font-semibold text-text-heading">{$tr("syndicates.planner")}</h3>
          <span class="text-xs text-text-muted"
            >{$tr(
              card.kind === "ranked" && card.maxRank ? "syndicates.highestRank" : "syndicates.hint",
            )}</span
          >
        {/if}
        <ol data-syndicate-ladder class="m-0 list-none divide-y divide-border-subtle p-0">
          {@render rankRows(groups.ladder)}
        </ol>
        {#if groups.negative.length}
          <details open={groups.negativeOpen} class="border-t border-border-subtle">
            <summary class="cursor-pointer p-3 font-semibold text-text-heading">
              {$tr("syndicates.negativeRanks")}
            </summary>
            <ol class="m-0 list-none divide-y divide-border-subtle p-0">
              {@render rankRows(groups.negative)}
            </ol>
          </details>
        {/if}
      </ThemedPanel>
    </article>
    {#if inv && meta}
      <aside class="self-start" data-syndicates-totals><SyndicatePlanner /></aside>
    {/if}
  </div>
{/if}

<style>
  .rank-costs :global([data-item-tile] > span:last-child) {
    display: block;
    font-variant-numeric: tabular-nums;
  }
  .rank-costs :global([data-item-tile] > span:last-child)::first-line {
    font-weight: 600;
  }

  @container (min-width: 80rem) {
    .ranks-grid:has(aside) {
      grid-template-columns: minmax(0, 1fr) 23rem;
    }
    aside {
      position: sticky;
      top: 3.5rem;
      max-height: calc(100vh - var(--titlebar-height) - var(--statusbar-height) - 4rem);
      overflow-y: auto;
    }
  }
</style>
