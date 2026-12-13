<script lang="ts">
  import type { Translator } from "../../lib/i18n.js";
  import type {
    QueueListedFilter,
    WorkbenchQueueRow as QueueRow,
  } from "../../lib/tradeWorkbench/queueModel.js";
  import { FIELD_CLASS } from "./fieldStyles.js";

  interface Props {
    filter: string;
    minPlat: number | null;
    maxPlat: number | null;
    listedFilter: QueueListedFilter;
    attentionOnly: boolean;
    attentionCount: number;
    t: Translator;
    noPriceHidden: number;
    matchingCount: number;
    selectedCount: number;
    selectFiltered: (next: (row: QueueRow) => boolean) => void;
    clearSelection: () => void;
  }

  let {
    filter = $bindable(),
    minPlat = $bindable(),
    maxPlat = $bindable(),
    listedFilter = $bindable(),
    attentionOnly = $bindable(),
    attentionCount,
    t,
    noPriceHidden,
    matchingCount,
    selectedCount,
    selectFiltered,
    clearSelection,
  }: Props = $props();

  let moreOpen = $state(false);
  const boundCount = $derived(Number(minPlat != null) + Number(maxPlat != null));
</script>

<div class="flex flex-wrap items-center gap-3">
  <input
    class="{FIELD_CLASS} min-w-0 flex-1"
    placeholder={t("workbench.filterPlaceholder")}
    aria-label={t("workbench.filterPlaceholder")}
    data-workbench-filter
    bind:value={filter}
  />
  <select
    class="{FIELD_CLASS} w-44"
    aria-label={t("workbench.filter.listedLabel")}
    data-workbench-listed
    bind:value={listedFilter}
  >
    <option value="all">{t("workbench.filter.listedAll")}</option>
    <option value="unlisted">{t("workbench.filter.listedUnlisted")}</option>
    <option value="listed">{t("workbench.filter.listedListed")}</option>
  </select>
  {#if attentionCount > 0 || attentionOnly}
    <button
      type="button"
      class="whitespace-nowrap rounded-full bg-warning/20 px-3 py-1 text-xs text-warning hover:bg-warning/30 aria-pressed:ring-1 aria-pressed:ring-warning"
      aria-pressed={attentionOnly}
      data-workbench-needs-attention
      data-workbench-needs-attention-count={attentionCount}
      onclick={() => (attentionOnly = !attentionOnly)}
    >
      {t("workbench.filter.needsAttention", { count: attentionCount })}
    </button>
  {/if}
  <button
    type="button"
    class="btn-secondary btn-sm"
    aria-expanded={moreOpen}
    data-workbench-more-filters
    onclick={() => (moreOpen = !moreOpen)}
  >
    {t("workbench.filter.more")}{#if boundCount}
      ({boundCount}){/if}
    <span aria-hidden="true">{moreOpen ? "▴" : "▾"}</span>
  </button>
</div>

{#if moreOpen}
  <div class="flex flex-wrap items-center gap-2">
    <input
      class="{FIELD_CLASS} w-24 text-right"
      type="number"
      min="0"
      placeholder={t("workbench.filter.minPlat")}
      aria-label={t("workbench.filter.minPlat")}
      data-workbench-min-plat
      bind:value={minPlat}
    />
    <input
      class="{FIELD_CLASS} w-24 text-right"
      type="number"
      min="0"
      placeholder={t("workbench.filter.maxPlat")}
      aria-label={t("workbench.filter.maxPlat")}
      data-workbench-max-plat
      bind:value={maxPlat}
    />
    <button
      type="button"
      class="btn-secondary btn-sm"
      disabled={matchingCount === 0}
      data-workbench-select-invert
      onclick={() => selectFiltered((row) => !row.selected)}
    >
      {t("common.selectInvert", { count: matchingCount })}
    </button>
  </div>
{/if}

<div class="flex flex-wrap items-center gap-2">
  <button
    type="button"
    class="btn-secondary btn-sm"
    disabled={matchingCount === 0}
    data-workbench-select-all
    onclick={() => selectFiltered(() => true)}
  >
    {t("common.selectMatching", { count: matchingCount })}
  </button>
  <button
    type="button"
    class="btn-secondary btn-sm"
    disabled={selectedCount === 0}
    data-workbench-select-none
    onclick={clearSelection}
  >
    {t("common.selectNoneCount", { count: selectedCount })}
  </button>
  {#if noPriceHidden > 0}
    <span class="text-xs text-warning" data-workbench-no-price-hidden={noPriceHidden}>
      {t("workbench.filter.noPriceHidden", { count: noPriceHidden })}
    </span>
  {/if}
</div>
