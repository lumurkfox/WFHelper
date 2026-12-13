<script lang="ts">
  import { locale, tr } from "../../lib/i18n.js";
  import { formatNumber } from "../../lib/format.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import type { Snippet } from "svelte";
  import SyndicateSigil from "./SyndicateSigil.svelte";

  let {
    card,
    resetIn,
    size,
    detail = false,
    children,
  }: {
    card: SyndicateCard;
    resetIn: string;
    size: number;
    detail?: boolean;
    children: Snippet;
  } = $props();

  const rank = $derived.by(() => {
    if (card.kind !== "ranked") return "";
    if (card.level === 0) return card.title || $tr("syndicates.neutralRank");
    const level = formatNumber(card.level, $locale);
    return card.title
      ? $tr("syndicates.rankTitle", { level, title: card.title })
      : $tr("browse.rankValue", { value: level });
  });
  const target = $derived(card.kind === "rankless" ? card.target : null);
  const scans = $derived.by(() => {
    if (card.kind !== "rankless") return "";
    if (card.scanStatus === "accepted") return $tr("syndicates.accepted");
    if (!target || card.scanStatus === "notAccepted") return $tr("syndicates.notAccepted");
    return $tr("syndicates.scanned", {
      count: formatNumber(target.scans ?? 0, $locale),
      required: formatNumber(target.scansRequired, $locale),
    });
  });
  const daily = $derived(card.daily);
</script>

{#snippet dailyStatus()}
  {#if daily}
    <span class="text-right text-xs" class:text-text-muted={daily.spent} data-syndicate-daily>
      {$tr(detail || daily.spent ? "syndicates.dailySpent" : "syndicates.dailyLeft", {
        amount: daily.remaining.toLocaleString($locale),
        time: resetIn,
      })}
    </span>
  {/if}
{/snippet}

<div class="flex items-center gap-3">
  <SyndicateSigil {card} {size} />
  <div class="min-w-0">
    {@render children()}
    {#if card.kind === "wiki"}
      {#if card.rankCount}
        <span class="text-xs"
          >{$tr("syndicates.rankCount", { count: formatNumber(card.rankCount, $locale) })}</span
        >
      {/if}
    {:else if card.kind === "notJoined"}
      <span class="text-xs text-text-muted" data-syndicate-rank>{$tr("syndicates.notJoined")}</span>
    {:else if card.kind === "ranked"}
      <span
        data-syndicate-rank={card.level}
        class="mt-1 inline-flex items-center gap-1 rounded bg-[var(--ui-control-bg)] px-2 py-0.5 text-xs"
        class:text-danger={card.negative}
      >
        {rank}
        {#if card.maxRank}
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            class="size-3.5 shrink-0 text-success"
            fill="none"
            stroke="currentColor"
            stroke-width="2"><path d="m2 8 4 4 8-8" /></svg
          >
        {/if}
      </span>
    {/if}
  </div>
</div>
{#if (card.kind === "wiki" || card.kind === "notJoined") && card.description}
  <p class="m-0 truncate" title={card.description}>{card.description}</p>
{:else if card.kind === "milestone"}
  <p class="m-0" data-syndicate-rank={card.level}>
    {card.level === 0
      ? $tr("syndicates.milestoneStart")
      : $tr("syndicates.milestone", {
          level: formatNumber(card.level, $locale),
          count: formatNumber(card.rankCount, $locale),
        })}
  </p>
{:else if card.kind === "ranked" || card.kind === "rankless"}
  {@const shown = card.kind === "ranked" ? card.shown : card.standing}
  {@const shownCap = card.kind === "ranked" ? card.shownCap : card.cap}
  {@const negative = shown < 0 || (card.kind === "ranked" && card.negative)}
  <div class="flex flex-col gap-1.5">
    <div>
      <strong
        class="text-xl font-semibold"
        class:text-danger={negative}
        class:text-text-heading={!negative}>{shown.toLocaleString($locale)}</strong
      >
      {#if shownCap !== null}{` / ${shownCap.toLocaleString($locale)}`}{/if}
      {#if card.kind === "rankless"}{$tr("syndicates.balance")}{/if}
    </div>
    <div class="standing-track h-1.5 rounded-full">
      <div class="standing-fill h-full rounded-full" style:width="{card.fraction * 100}%"></div>
    </div>
    {#if card.kind === "ranked" || (detail && daily)}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
        {#if card.kind === "ranked"}
          <span class="text-xs">
            {#if card.nextLevel === null}
              {$tr("syndicates.highestRank")}
            {:else if card.standingToNext === 0}
              {$tr("syndicates.readyToRankUp", { level: formatNumber(card.nextLevel, $locale) })}
            {:else}
              {$tr("syndicates.toNextRank", {
                amount: card.standingToNext.toLocaleString($locale),
                level: formatNumber(card.nextLevel, $locale),
              })}
            {/if}
          </span>
        {/if}
        {#if detail && daily}
          <span class="ml-auto text-right">{@render dailyStatus()}</span>
        {/if}
      </div>
    {/if}
  </div>
  {#if card.kind === "rankless"}
    <div class="flex flex-wrap justify-between gap-1 text-xs" data-simaris-target>
      <span
        >{target?.enemyName
          ? $tr("syndicates.synthesisTargetNamed", { name: target.enemyName })
          : $tr("syndicates.synthesisTarget")}</span
      >
      <span>{scans}</span>
    </div>
  {/if}
{/if}
{#if daily && (!detail || (card.kind !== "ranked" && card.kind !== "rankless"))}
  <div class="mt-auto text-right text-xs">{@render dailyStatus()}</div>
{/if}

<style>
  .standing-track {
    background: color-mix(in srgb, var(--text-muted) 25%, transparent);
  }
  .standing-fill {
    background: var(--accent);
  }
</style>
