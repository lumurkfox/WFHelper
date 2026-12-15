<script lang="ts">
  import type {
    SyndicateOfferingCategory,
    SyndicateWikiEntry,
  } from "../../../config/shared/syndicateWikiTypes.js";
  import { locale, tr } from "../../lib/i18n.js";
  import {
    filterOfferings,
    groupOfferingsByRank,
    isOwned,
    OFFERING_CATEGORY_LABELS,
    offeringTypeCounts,
  } from "../../lib/syndicates/detail.js";
  import {
    isOfferingLocked,
    offeringKey,
    offeringMarketItems,
    offeringValues,
    sortOfferingsByValue,
    type OfferingSort,
  } from "../../lib/syndicates/offeringValue.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import { itemDb, usableInventory, wfmItems } from "../../stores/data.js";
  import { offeringPriceSource } from "../../stores/offeringPrices.js";
  import { syndicateOfferingSort } from "../../stores/syndicateOfferingSort.js";
  import SearchBox from "../SearchBox.svelte";
  import SegmentedControl from "../SegmentedControl.svelte";
  import OfferingRow from "./OfferingRow.svelte";

  let { entry, card }: { entry: SyndicateWikiEntry; card: SyndicateCard } = $props();
  let query = $state("");
  let rank = $state<number | null | "all">("all");
  let type = $state<SyndicateOfferingCategory | "all">("all");
  let hideOwned = $state(false);

  const categories = Object.keys(OFFERING_CATEGORY_LABELS) as SyndicateOfferingCategory[];
  const counts = $derived(offeringTypeCounts(entry.offerings));
  const ranks = $derived(
    [...new Set(entry.offerings.map((item) => item.requiredRank))].sort(
      (a, b) => (a ?? -Infinity) - (b ?? -Infinity),
    ),
  );
  const playerRank = $derived(
    card.kind === "ranked" || card.kind === "milestone"
      ? card.level
      : card.kind === "notJoined"
        ? 0
        : null,
  );
  const filtered = $derived(
    filterOfferings(entry.offerings, {
      query,
      rank,
      type,
      hideOwned: hideOwned && !!$usableInventory,
      isOwned: (item) => isOwned($usableInventory, item),
    }),
  );
  const groups = $derived(groupOfferingsByRank(filtered, entry.ranks, playerRank, $locale));

  // Values come from the renderer's price cache only: nothing here asks the market.
  const marketRows = $derived(offeringMarketItems(entry.offerings, $itemDb, $wfmItems));
  const values = $derived(offeringValues(entry.offerings, marketRows, $offeringPriceSource));
  const sortOptions = $derived([
    { value: "rank" as const, label: $tr("common.rank") },
    { value: "plat" as const, label: $tr("common.platinum") },
    { value: "platPerStanding" as const, label: $tr("syndicates.sort.platPerStanding") },
  ]);
  const byValue = $derived(
    $syndicateOfferingSort === "rank"
      ? []
      : sortOfferingsByValue(
          filtered,
          $syndicateOfferingSort,
          (item) => values.get(offeringKey(item)),
          (item) => item.requiredRank,
        ),
  );
  const hasLadder = $derived(entry.ranks.length > 0);

  function clear() {
    query = "";
    rank = type = "all";
    hideOwned = false;
  }

  // SearchBox doesn't forward attributes to its input.
  function markSearch(node: HTMLElement) {
    node.querySelector("input")?.setAttribute("data-offerings-search", "");
  }
</script>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center gap-3">
    <div use:markSearch>
      <SearchBox bind:value={query} placeholder={$tr("syndicates.searchOfferings")} />
    </div>
    {#if entry.ranks.length}
      <div
        class="flex flex-wrap items-center gap-1"
        role="group"
        aria-label={$tr("syndicates.section.ranks")}
      >
        <button
          type="button"
          data-offerings-rank="all"
          aria-pressed={rank === "all"}
          onclick={() => (rank = "all")}>{$tr("common.all")}</button
        >
        {#each ranks as level}
          <button
            type="button"
            data-offerings-rank={level ?? "none"}
            aria-pressed={rank === level}
            onclick={() => (rank = level)}
          >
            {level === null ? $tr("syndicates.noRank") : $tr("browse.rankValue", { value: level })}
          </button>
        {/each}
      </div>
    {/if}
    {#if $usableInventory}
      <label class="flex cursor-pointer items-center gap-2 text-sm text-text-secondary">
        <input
          type="checkbox"
          data-offerings-hide-owned
          bind:checked={hideOwned}
          class="accent-accent"
        />
        {$tr("syndicates.hideOwned")}
      </label>
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-1">
    <button
      type="button"
      data-offerings-type="all"
      aria-pressed={type === "all"}
      onclick={() => (type = "all")}>{$tr("common.all")} ({entry.offerings.length})</button
    >
    {#each categories as category}
      {#if counts[category]}
        <button
          type="button"
          data-offerings-type={category}
          aria-pressed={type === category}
          onclick={() => (type = category)}
        >
          {$tr(OFFERING_CATEGORY_LABELS[category])} ({counts[category]})
        </button>
      {/if}
    {/each}
    <div
      data-offerings-sort
      class="ml-auto flex items-center gap-2 pl-2 text-xs text-text-secondary"
      role="group"
      aria-label={$tr("common.sort")}
    >
      {$tr("common.sort")}
      <SegmentedControl
        value={$syndicateOfferingSort}
        options={sortOptions}
        onChange={(value: OfferingSort) => syndicateOfferingSort.set(value)}
      />
    </div>
  </div>

  {#snippet empty()}
    <div data-offerings-empty class="flex items-center gap-3 py-4 text-sm text-text-secondary">
      {query.trim()
        ? $tr("syndicates.noMatch", { query: query.trim() })
        : $tr("syndicates.noFilterMatch")}
      <button type="button" data-offerings-clear onclick={clear}>{$tr("syndicates.clear")}</button>
    </div>
  {/snippet}

  {#if $syndicateOfferingSort === "rank"}
    {#each groups as group}
      <section
        data-offerings-group={group.rank ?? "none"}
        data-locked={group.locked || undefined}
        class="grid gap-2"
      >
        {#if entry.ranks.length}
          <h3 class="m-0 flex items-center gap-3 text-sm font-semibold text-text-heading">
            {#if group.rank === null}
              {$tr("syndicates.noRank")}
            {:else}
              {group.title
                ? $tr("syndicates.rankTitle", { level: group.rank, title: group.title })
                : $tr("browse.rankValue", { value: group.rank })}
              {#if group.locked}
                <span class="flex items-center gap-1 text-xs text-text-secondary">
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  >
                    <rect x="5" y="10" width="14" height="11" rx="2" /><path
                      d="M8 10V7a4 4 0 0 1 8 0v3"
                    />
                  </svg>
                  {$tr("syndicates.reachRank", { level: group.rank })}
                </span>
              {/if}
            {/if}
          </h3>
        {/if}
        <div
          class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-2"
          class:opacity-70={group.locked}
        >
          {#each group.items as item}
            <OfferingRow {item} value={values.get(offeringKey(item))} />
          {/each}
        </div>
      </section>
    {:else}
      {@render empty()}
    {/each}
  {:else if byValue.length}
    <div
      data-offerings-sorted={$syndicateOfferingSort}
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-2"
    >
      {#each byValue as item}
        <OfferingRow
          {item}
          value={values.get(offeringKey(item))}
          showRank={hasLadder}
          locked={isOfferingLocked(item.requiredRank, hasLadder, playerRank)}
        />
      {/each}
    </div>
  {:else}
    {@render empty()}
  {/if}
</div>

<style>
  button {
    cursor: pointer;
    border: 1px solid var(--ui-control-border);
    border-radius: var(--radius-md);
    padding: 0.25rem 0.6rem;
    font-size: 0.75rem;
    color: var(--text-secondary);
  }
  button:hover,
  button[aria-pressed="true"] {
    border-color: var(--accent);
    color: var(--accent);
  }
  button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    font-weight: 600;
  }
</style>
