<script lang="ts">
  import { CREDITS_ICON_URL } from "../../lib/assetUrls.js";
  import { formatNumber, formatOwnedNeeded } from "../../lib/format.js";
  import { locale, tr } from "../../lib/i18n.js";
  import {
    aggregateNeeds,
    alignmentConflicts,
    planSteps,
    type SyndicateGoalPlan,
  } from "../../lib/syndicates/rankup.js";
  import { costCurrency } from "../../lib/syndicates/currency.js";
  import { localizeSyndicates } from "../../lib/syndicates/names.js";
  import { SYNDICATE_RANKS } from "../../data/syndicateRanks.js";
  import { componentOwnership, inventoryData, itemDb, syndicateNames } from "../../stores/data.js";
  import { clearSyndicateGoals, syndicateGoals } from "../../stores/syndicateGoals.js";
  import ItemImage from "../ItemImage.svelte";
  import ThemedButton from "../ThemedButton.svelte";
  import ThemedPanel from "../ThemedPanel.svelte";

  const syndicates = $derived(localizeSyndicates(SYNDICATE_RANKS, $syndicateNames));
  const NAME_BY_TAG = $derived(new Map(syndicates.map((meta) => [meta.tag, meta.name])));

  const db = $derived($itemDb);
  const inv = $derived($inventoryData);
  const owned = $derived($componentOwnership);
  const plans = $derived.by(() => {
    const result: SyndicateGoalPlan[] = [];
    for (const meta of syndicates) {
      const targetLevel = $syndicateGoals[meta.tag];
      if (targetLevel == null) continue;
      const steps = planSteps(inv, meta, targetLevel);
      if (steps.length) result.push({ meta, targetLevel, steps });
    }
    return result;
  });

  const totals = $derived(aggregateNeeds(plans, inv, owned));
  const conflicts = $derived(alignmentConflicts(plans.map((plan) => plan.meta)));
  const hasGoals = $derived(Object.keys($syndicateGoals).length > 0);
  // Bits come out of the same credit balance, so the total folds them in and says so.
  const totalsIncludeBits = $derived(
    plans.some(
      (plan) =>
        costCurrency(plan.meta).tileKey === "bits" && plan.steps.some((step) => step.credits > 0),
    ),
  );
</script>

<ThemedPanel className="flex flex-col gap-3 p-3">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h3 class="m-0 text-sm font-semibold text-text-primary">{$tr("syndicates.totalsTitle")}</h3>
    <ThemedButton disabled={!hasGoals} onClick={clearSyndicateGoals}>
      {$tr("syndicates.clearGoals")}
    </ThemedButton>
  </div>
  {#if plans.length === 0}
    <p class="m-0 text-xs text-text-muted">{$tr("syndicates.noGoals")}</p>
  {:else}
    {#each conflicts as conflict (conflict.a + conflict.b)}
      <p class="m-0 text-xs text-warning" data-syndicate-conflict>
        {$tr("syndicates.alignmentWarning", {
          a: NAME_BY_TAG.get(conflict.a) ?? conflict.a,
          b: NAME_BY_TAG.get(conflict.b) ?? conflict.b,
        })}
      </p>
    {/each}

    {@const credits = formatOwnedNeeded(totals.credits.owned, totals.credits.needed, $locale)}
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <img class="h-4 w-4 object-contain" src={CREDITS_ICON_URL} alt={$tr("common.credits")} />
      <span class="flex flex-col tabular-nums">
        <strong>{credits.needed}</strong>
        {#if totals.credits.known}
          <span class="text-text-secondary"
            >{$tr("syndicates.haveAmount", { amount: credits.owned })}</span
          >
        {/if}
      </span>
      {#if totals.credits.known && totals.credits.missing > 0}
        <span class="text-danger">
          {$tr("syndicates.missingAmount", {
            amount: formatNumber(totals.credits.missing, $locale),
          })}
        </span>
      {/if}
    </div>

    {#if totalsIncludeBits}
      <p class="m-0 text-xs text-text-muted" data-totals-includes-bits>
        {$tr("syndicates.totalsIncludesBits")}
      </p>
    {/if}

    {#if totals.unknownCosts.length > 0}
      <p class="m-0 text-xs text-text-muted" data-totals-cost-unknown>
        {$tr("syndicates.totalsMissingCost")}
      </p>
    {/if}

    {#if totals.items.length > 0}
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        {#each totals.items as item (item.itemType)}
          {@const label = db[item.itemType]?.displayName ?? item.name}
          {@const pair = formatOwnedNeeded(item.owned, item.needed, $locale)}
          <li class="flex items-center gap-2 text-xs" data-syndicate-total-item>
            <span class="h-4 w-4 shrink-0 overflow-hidden">
              <ItemImage
                src={db[item.itemType]?.imageUrl ?? null}
                alt={label}
                auditKey={item.name}
                cls="h-4 w-4"
              />
            </span>
            <span class="flex-1 truncate text-text-secondary" title={label}>{label}</span>
            <span class="flex flex-col text-right tabular-nums">
              <strong>{pair.needed}</strong>
              <span class={item.missing > 0 ? "text-danger" : "text-success"}>
                {$tr("syndicates.haveAmount", { amount: pair.owned })}
              </span>
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    <div class="flex flex-col gap-1">
      {#each totals.standing as pool (pool.bin)}
        <div class="flex items-baseline gap-2 text-xs" data-syndicate-pool={pool.bin}>
          <span class="flex-1 truncate text-text-secondary">
            {pool.tags.map((tag) => NAME_BY_TAG.get(tag) ?? tag).join(", ")}
          </span>
          <span class="text-text-muted"
            >{$tr("dailies.standing", { amount: formatNumber(pool.needed, $locale) })}</span
          >
          <span class="whitespace-nowrap text-text-muted">
            {pool.daysEstimate === 0
              ? $tr("syndicates.daysToday")
              : $tr("syndicates.daysEstimate", { days: String(pool.daysEstimate) })}
          </span>
        </div>
      {/each}
    </div>
  {/if}
</ThemedPanel>
