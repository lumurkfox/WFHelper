<script lang="ts">
  import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
  import { locale, tr as translate } from "../../lib/i18n.js";
  import {
    earningKey,
    tradeInRows,
    tradeInTotal,
    type dailyCapInfo,
  } from "../../lib/syndicates/detail.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import { simarisStatus } from "../../lib/syndicates/simaris.js";
  import { usableInventory } from "../../stores/data.js";
  import ItemImage from "../ItemImage.svelte";
  import ThemedPanel from "../ThemedPanel.svelte";

  let {
    entry,
    card,
    daily,
    resetIn,
  }: {
    entry: SyndicateWikiEntry;
    card: SyndicateCard;
    daily: ReturnType<typeof dailyCapInfo>;
    resetIn: string;
  } = $props();

  const rows = $derived(tradeInRows(entry.tradeIns, $usableInventory));
  const total = $derived(tradeInTotal(rows));
  const reward = $derived(card.kind === "rankless" ? card.target?.rewardStanding : null);
  const cap = $derived(simarisStatus(null).cap.toLocaleString($locale));
</script>

<div class="flex flex-col gap-4 text-sm text-text-secondary tabular-nums">
  <div class="overview-grid grid gap-4">
    <ThemedPanel className="flex min-w-0 flex-col gap-2 p-4 leading-relaxed">
      <h3 class="m-0 text-base font-semibold text-text-heading">
        {$translate(entry.kind === "milestone" ? "syndicates.howToRank" : "syndicates.howToEarn")}
      </h3>
      {#if entry.tag === "LibrarySyndicate"}
        <p class="m-0">{$translate("syndicates.simarisBalance", { cap })}</p>
      {/if}
      <p class="m-0">
        {$translate(earningKey(entry), {
          name: card.name,
        })}
      </p>
      {#if entry.tag === "LibrarySyndicate"}
        <p class="m-0">
          {reward == null
            ? $translate("syndicates.targetUncapped")
            : $translate("syndicates.targetReward", { amount: reward.toLocaleString($locale) })}
          <strong class="font-medium text-text-heading"
            >{$translate("syndicates.targetWarning", { cap })}</strong
          >
        </p>
      {/if}
    </ThemedPanel>
    {#if daily}
      <ThemedPanel className="p-4">
        <div data-syndicate-daily-cap class="flex flex-col gap-2">
          <h3 class="m-0 text-base font-semibold text-text-heading">
            {$translate("syndicates.dailyCap")}
          </h3>
          {#if daily.cap !== null && daily.remaining !== null}
            <strong class="text-text-heading"
              >{$translate("syndicates.remaining", {
                remaining: daily.remaining.toLocaleString($locale),
                cap: daily.cap.toLocaleString($locale),
              })}</strong
            >
          {/if}
          <span
            >{$translate("syndicates.capFormula", {
              base: (16000).toLocaleString($locale),
              step: (500).toLocaleString($locale),
            })}</span
          >
          <span>{$translate(daily.shared ? "syndicates.sharedCap" : "syndicates.ownCap")}</span>
          <span class="text-xs">{$translate("dailies.resetsIn", { time: resetIn })}</span>
        </div>
      </ThemedPanel>
    {/if}
  </div>
  {#if rows.length}
    <ThemedPanel className="p-4">
      <div data-syndicate-tradeins>
        <div class="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h3 id="trade-ins" class="m-0 text-base font-semibold text-text-heading">
            {$translate("syndicates.tradeIns")}
          </h3>
          <span class="text-xs"
            >{$translate(
              entry.tradeInsCappedByDailyLimit ? "syndicates.capped" : "syndicates.uncapped",
            )}</span
          >
        </div>
        <table aria-labelledby="trade-ins" class="w-full border-collapse text-right">
          <thead class="text-xs">
            <tr>
              <th scope="col" class="text-left">{$translate("common.item")}</th>
              <th scope="col">{$translate("syndicates.each")}</th>
              {#if $usableInventory}
                <th scope="col">{$translate("common.owned")}</th>
                <th scope="col">{$translate("syndicates.worth")}</th>
              {/if}
            </tr>
          </thead>
          <tbody>
            {#each rows as row}
              <tr class="border-t border-border-subtle">
                <td class="text-left text-text-heading">
                  <div class="flex items-center gap-2 [overflow-wrap:anywhere]">
                    <ItemImage
                      src={row.iconUrl}
                      fallbackSrc={row.iconFallbackUrl}
                      alt={row.name}
                      cls="!size-8 shrink-0"
                    />
                    {row.name}
                  </div>
                </td>
                <td>{row.standing.toLocaleString($locale)}</td>
                {#if row.owned !== null && row.worth !== null}
                  <td>{row.owned.toLocaleString($locale)}</td>
                  <td>{row.worth.toLocaleString($locale)}</td>
                {/if}
              </tr>
            {/each}
          </tbody>
          {#if total !== null}
            <tfoot class="border-t border-border-subtle font-semibold text-text-heading">
              <tr
                ><td colspan="4"
                  >{$translate("syndicates.totalWorth", {
                    amount: total.toLocaleString($locale),
                  })}</td
                ></tr
              >
            </tfoot>
          {/if}
        </table>
      </div>
    </ThemedPanel>
  {/if}
</div>

<style>
  @container (min-width: 46rem) {
    .overview-grid:has([data-syndicate-daily-cap]) {
      grid-template-columns: minmax(0, 2fr) minmax(17rem, 1fr);
    }
  }
  th,
  td {
    padding: 0.5rem;
  }
</style>
