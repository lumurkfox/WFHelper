<script lang="ts">
  import { onMount } from "svelte";
  import { componentUniqueNameAliases } from "../../../config/shared/componentNames.js";
  import { resolveDrops } from "../../lib/resolveDrops.js";
  import { parseIsoDate, timeToStrict } from "../../lib/format.js";
  import { tr, type MessageKey, type Translator } from "../../lib/i18n.js";
  import { invoke } from "../../lib/ipc.js";
  import { itemLabel } from "../../lib/itemLabel.js";
  import type { DropInfo } from "../../types/inventory.js";
  import type { PlannedItem } from "../../lib/masteryPlanner.js";
  import { crackingFissuresForEra } from "../../lib/relic/crackingFissures.js";
  import { buildCrackingPlan } from "../../lib/relic/crackingPlan.js";
  import { fissureTierClass } from "../../lib/relic/relicConstants.js";
  import {
    relicFarmLine,
    relicFarmSummary,
    relicFarmTooltip,
  } from "../../lib/relic/relicDropLocations.js";
  import { formatNeedChance, varziaRelicKeysFromWorldState } from "../../lib/relic/relicNeed.js";
  import {
    buildRewardGameRefsBySlug,
    buildRewardNeedContext,
  } from "../../lib/relic/rewardNeedContext.js";
  import { clockStore } from "../../lib/timers.js";
  import { mountWorldPolling } from "../../lib/world/useWorldView.js";
  import { worldLabel } from "../../lib/world/worldLabels.js";
  import { foundryData, inventoryData, itemDb, parsedItems, wfmItems } from "../../stores/data.js";
  import { inventorySafetyContext } from "../../stores/inventorySafety.js";
  import { masteryData } from "../../stores/mastery.js";
  import { openRelicDetailed } from "../../stores/modals.js";
  import { relicDb, relicOwnedCounts, relicViewState } from "../../stores/relics.js";
  import { worldData, worldLabels } from "../../stores/world.js";

  let { items }: { items: PlannedItem[] } = $props();
  type Plan = ReturnType<typeof buildCrackingPlan>;
  type Era = Plan["owned"][number] | Plan["notOwned"][number];

  function sourceLine(drop: DropInfo, translate: Translator) {
    const fields = [drop.location];
    if (typeof drop.rotation === "string" && drop.rotation) {
      fields.push(translate("relics.farm.rotation", { rotation: drop.rotation }));
    }
    if (drop.chance) fields.push(`${drop.chance.toFixed(1)}%`);
    return fields.join(translate("relics.farm.separator"));
  }

  let expanded = $state(false);
  let loadFailed = $state(false);
  const now = clockStore(1000);
  onMount(mountWorldPolling);

  onMount(async () => {
    if ($relicDb) return;

    try {
      const db = await invoke("getRelicDatabase");
      if (db) {
        relicDb.update((current) => current ?? db);
      } else {
        loadFailed = true;
        console.error("[CrackingPlanner] getRelicDatabase returned no data");
      }
    } catch (error) {
      loadFailed = true;
      console.error("[CrackingPlanner] getRelicDatabase failed:", error);
    }
  });

  const gameRefBySlug = $derived(buildRewardGameRefsBySlug($wfmItems));
  const context = $derived(
    buildRewardNeedContext({
      safety: $inventorySafetyContext,
      foundry: $foundryData,
      masteryData: $masteryData,
      parsedItems: $parsedItems,
      gameRefBySlug,
    }),
  );
  const squadSize = $derived($relicViewState.squadSize);
  const varziaKeys = $derived($relicDb && varziaRelicKeysFromWorldState($relicDb, $worldData));
  const emptyRelicDb = $derived($relicDb !== null && Object.keys($relicDb.groups).length === 0);
  const plan = $derived(
    $relicDb && !emptyRelicDb && items.length && $inventoryData
      ? buildCrackingPlan(
          items,
          $relicDb,
          $relicOwnedCounts,
          context,
          (part, item) => {
            const aliases = componentUniqueNameAliases(part.uniqueName);
            const component = $itemDb[item.uniqueName]?.components?.find(
              (entry) => entry.uniqueName && aliases.includes(entry.uniqueName),
            );
            return resolveDrops(component?.drops?.length ? component : part, $itemDb, null);
          },
          varziaKeys ?? undefined,
          squadSize,
        )
      : null,
  );
  const count = $derived(plan?.notOwned.reduce((sum, group) => sum + group.rows.length, 0) ?? 0);
</script>

{#snippet eraGroup(group: Era, secondary: boolean)}
  {@const tier = fissureTierClass(group.era)}
  {@const fissures = crackingFissuresForEra($worldData?.fissures, group.era, $now)}
  <div
    class="grid min-w-0 gap-1.5"
    data-testid="cracking-era"
    data-era={group.era}
    data-owned={!secondary}
  >
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h4
        class="world-badge-{tier} rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-bold uppercase tracking-[0.06em]"
      >
        {$tr(`relics.tier.${tier}` as MessageKey)}
      </h4>
      {#each fissures as f}
        <span
          class="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs"
          data-testid="cracking-fissure"
          data-fissure-tier={fissureTierClass(f.tier)}
        >
          {#if fissureTierClass(f.tier) === "omnia"}
            <span class="world-badge-omnia rounded-sm px-1">{$tr("relics.tier.omnia")}</span>
          {/if}
          <strong class="text-text-primary"
            >{worldLabel($worldLabels, f.missionType) || $tr("common.mission")}</strong
          >
          {#if f.isHard}
            <span
              class="rounded-sm bg-warning/20 px-1 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.06em] text-warning"
              title={$tr("common.steelPath")}>{$tr("world.spBadge")}</span
            >
          {/if}
          <span class="text-text-secondary"
            >{worldLabel($worldLabels, f.node) || $tr("common.unknown")}</span
          >
          <span class="shrink-0 font-display tabular-nums text-text-primary"
            >{timeToStrict(parseIsoDate(f.expiry), $now)}</span
          >
        </span>
      {:else}
        <span class="text-xs text-text-muted" data-testid="cracking-no-fissures"
          >{$tr("world.noFissuresAny")}</span
        >
      {/each}
    </div>
    {#each group.rows as row (row.group.key)}
      {@const farm = relicFarmSummary(row.group, varziaKeys?.has(row.group.key), 3)}
      <button
        type="button"
        data-testid="cracking-relic"
        data-relic-key={row.group.key}
        class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-1.5 text-left text-xs hover:border-accent-dim"
        class:opacity-75={secondary}
        onclick={() => openRelicDetailed(row.group)}
      >
        <span class="grid min-w-32 gap-0.5">
          <strong class="font-display text-sm text-text-primary">{row.group.name}</strong>
          {#if "copies" in row}
            <span class="flex flex-wrap gap-x-2 tabular-nums text-text-muted">
              {#each row.copies as copy}
                <span>{$tr(`relics.quality.${copy.quality}`)} ×{copy.count}</span>
              {/each}
            </span>
          {/if}
        </span>
        <span class="grid flex-1 basis-56 gap-0.5 text-text-secondary">
          {#each row.parts as { part, item }}
            <span>{itemLabel(part)} <span class="text-text-muted">→ {itemLabel(item)}</span></span>
          {/each}
        </span>
        {#if row.partCount > 1}
          <span class="text-text-secondary"
            >{$tr("mastery.planner.cracking.parts", { count: row.partCount })}</span
          >
        {/if}
        {#if row.needLevel && row.needChance != null}
          {@const quality = $tr(`relics.quality.${row.quality}`)}
          {@const tooltip = `${quality} · ${$tr("relics.need.tooltip", { n: squadSize })}`}
          <span
            class="relic-status-tag"
            title={varziaKeys ? tooltip : `${tooltip} ${$tr("relics.need.varziaUnknown")}`}
          >
            {$tr(`relics.need.${row.needLevel}`)} · {formatNeedChance(row.needChance)}
          </span>
        {/if}
        <span
          class="basis-full text-xs text-text-muted"
          data-testid="cracking-relic-farm"
          title={relicFarmTooltip(farm, $tr)}
        >
          {relicFarmLine(farm, $tr)}
        </span>
      </button>
    {/each}
  </div>
{/snippet}

<section
  class="mt-3 grid gap-3 rounded-[var(--radius-lg)] border border-[var(--ui-panel-border)] bg-[var(--ui-panel-bg)] p-3 text-xs text-text-muted"
  data-testid="cracking-planner"
>
  <h3 class="font-display text-sm font-semibold text-text-secondary">
    {$tr("mastery.planner.cracking.title")}
  </h3>
  {#if !items.length}
    <p data-testid="cracking-no-pins">{$tr("mastery.planner.cracking.noPins")}</p>
  {:else if !$inventoryData}
    <p data-testid="cracking-no-inventory">{$tr("mastery.planner.cracking.noInventory")}</p>
  {:else if !plan && (loadFailed || emptyRelicDb)}
    <p data-testid="cracking-load-error">{$tr("relics.loadFailed")}</p>
  {:else if !plan}
    <p data-testid="cracking-loading">{$tr("common.loading")}</p>
  {:else if !plan.hasMissingRelicParts && !plan.nonRelicParts.length}
    <p data-testid="cracking-no-parts">{$tr("mastery.planner.cracking.noParts")}</p>
  {:else if plan.hasMissingRelicParts}
    {#each plan.owned as group (group.era)}
      {@render eraGroup(group, false)}
    {:else}
      <p data-testid="cracking-no-owned">{$tr("mastery.planner.cracking.noOwned")}</p>
    {/each}
    {#if count}
      <button
        type="button"
        class="justify-self-start rounded-[var(--radius-sm)] border border-[var(--border)] px-1.5 py-0.5 text-text-secondary hover:border-accent-dim hover:text-accent"
        data-testid="cracking-not-owned-toggle"
        aria-expanded={expanded}
        onclick={() => (expanded = !expanded)}
      >
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
        {$tr("mastery.planner.cracking.notOwned", { count })}
      </button>
      {#if expanded}
        {#each plan.notOwned as group (group.era)}
          {@render eraGroup(group, true)}
        {/each}
      {/if}
    {/if}
  {/if}
  {#if plan?.nonRelicParts.length}
    <section class="grid min-w-0 gap-1.5" data-testid="cracking-nonrelic">
      <h4 class="font-display font-semibold text-text-secondary">
        {$tr("mastery.planner.cracking.nonRelic")}
      </h4>
      {#each plan.nonRelicParts as { part, item, sources, more }}
        <div
          class="grid gap-0.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-1.5 text-xs text-text-muted"
          data-testid="cracking-nonrelic-part"
        >
          <span class="text-text-secondary">
            {itemLabel(part)} <span class="text-text-muted">→ {itemLabel(item)}</span>
          </span>
          {#each sources as drop}
            <span>{sourceLine(drop, $tr)}</span>
          {:else}
            <span>{$tr("relics.farm.unknown")}</span>
          {/each}
          {#if more}
            <span>{$tr("common.moreCount", { count: more })}</span>
          {/if}
        </div>
      {/each}
    </section>
  {/if}
</section>

<style>
  .relic-status-tag {
    width: fit-content;
    border: 1px solid color-mix(in oklab, var(--info) 44%, transparent);
    border-radius: var(--radius-sm);
    background: color-mix(in oklab, var(--info) 14%, transparent);
    color: color-mix(in oklab, var(--info) 84%, white);
    padding: 0.08rem 0.32rem;
    font-family: var(--font-display);
    font-size: 0.62rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    line-height: 1.2;
  }
</style>
