<script lang="ts">
  import { tr } from "../../lib/i18n.js";
  import {
    isMedianStrategy,
    WORKBENCH_STRATEGY_IDS,
    type WorkbenchStrategyId,
  } from "../../lib/tradeWorkbench/pricingStrategies.js";
  import { STRATEGY_KEYS } from "../../lib/tradeWorkbench/strategyLabels.js";
  import {
    DEFAULT_WORKBENCH_PRICING,
    guardsAtDefaults,
    isValidPricingField,
  } from "../../stores/workbenchPricing.js";
  import { FIELD_CLASS } from "./fieldStyles.js";

  interface Props {
    marketDone: number;
    marketTotal: number;
    marketBusy: boolean;
    remainingMarketCount: number;
    onLoadMarket: () => void;
    onStopMarket: () => void;
    strategyId: WorkbenchStrategyId;
    percentOffset: number;
    averageCount: number;
    averageThreshold: number;
    marginCost: number;
    costNeeded: boolean;
    marginPercent: number;
    medianOffset: number;
    dampMinBelow: number;
    dampMaxPercent: number;
    dampMaxPlat: number;
    outlierPercentInput: number | null | undefined;
    salesFloorPercentInput: number | null | undefined;
  }

  let {
    marketDone,
    marketTotal,
    marketBusy,
    remainingMarketCount,
    onLoadMarket,
    onStopMarket,
    strategyId = $bindable(),
    percentOffset = $bindable(),
    averageCount = $bindable(),
    averageThreshold = $bindable(),
    marginCost = $bindable(),
    costNeeded,
    marginPercent = $bindable(),
    medianOffset = $bindable(),
    dampMinBelow = $bindable(),
    dampMaxPercent = $bindable(),
    dampMaxPlat = $bindable(),
    outlierPercentInput = $bindable(),
    salesFloorPercentInput = $bindable(),
  }: Props = $props();

  const t = $derived($tr);

  const PRICING_FIELD_CLASS = FIELD_CLASS + " w-20 aria-[invalid=true]:border-danger!";
  const LABEL_CLASS = "flex items-center gap-2 text-sm text-text-secondary";
  const GUARD_LABEL_CLASS =
    "flex flex-col items-start justify-end gap-1 text-sm text-text-secondary";
  const hintId = $props.id();
  let advanced = $state(false);
  const guardsValid = $derived(
    isValidPricingField("dampMinBelow", dampMinBelow) &&
      isValidPricingField("dampMaxPercent", dampMaxPercent) &&
      isValidPricingField("dampMaxPlat", dampMaxPlat) &&
      isValidPricingField("outlierPercent", outlierPercentInput) &&
      isValidPricingField("salesFloorPercent", salesFloorPercentInput),
  );
  const guardsShown = $derived(advanced || !guardsValid);
  const guardsDefault = $derived(
    outlierPercentInput != null &&
      salesFloorPercentInput != null &&
      guardsAtDefaults({
        dampMinBelow,
        dampMaxPercent,
        dampMaxPlat,
        outlierPercent: outlierPercentInput,
        salesFloorPercent: salesFloorPercentInput,
      }),
  );

  function resetGuards() {
    dampMinBelow = DEFAULT_WORKBENCH_PRICING.dampMinBelow;
    dampMaxPercent = DEFAULT_WORKBENCH_PRICING.dampMaxPercent;
    dampMaxPlat = DEFAULT_WORKBENCH_PRICING.dampMaxPlat;
    outlierPercentInput = DEFAULT_WORKBENCH_PRICING.outlierPercent;
    salesFloorPercentInput = DEFAULT_WORKBENCH_PRICING.salesFloorPercent;
  }
</script>

<div class="flex flex-wrap items-center gap-3" data-workbench-strategy>
  <label class={LABEL_CLASS}>
    {t("workbench.priceAt")}
    <select class="{FIELD_CLASS} w-52" bind:value={strategyId}>
      {#each WORKBENCH_STRATEGY_IDS as id (id)}
        <option value={id}>{t(STRATEGY_KEYS[id])}</option>
      {/each}
    </select>
  </label>
  {#if strategyId === "percent-offset"}
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.percentLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        aria-invalid={!isValidPricingField("percentOffset", percentOffset)}
        bind:value={percentOffset}
      />
    </label>
  {:else if strategyId === "bounded-cheapest-average"}
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.countLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        min="1"
        aria-invalid={!isValidPricingField("averageCount", averageCount)}
        bind:value={averageCount}
      />
    </label>
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.thresholdLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        min="0"
        aria-invalid={!isValidPricingField("averageThreshold", averageThreshold)}
        bind:value={averageThreshold}
      />
    </label>
  {:else if strategyId === "target-margin"}
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.costLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        min="0"
        aria-invalid={costNeeded}
        aria-describedby={costNeeded ? `${hintId}-cost` : undefined}
        bind:value={marginCost}
      />
    </label>
    {#if costNeeded}
      <span id="{hintId}-cost" class="text-sm text-danger">
        {t("workbench.strategy.costNeeded")}
      </span>
    {/if}
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.marginLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        aria-invalid={!isValidPricingField("marginPercent", marginPercent)}
        bind:value={marginPercent}
      />
    </label>
  {:else if isMedianStrategy(strategyId)}
    <label class={LABEL_CLASS}>
      {t("workbench.strategy.medianOffsetLabel")}
      <input
        class={PRICING_FIELD_CLASS}
        type="number"
        step="1"
        data-workbench-median-offset
        aria-invalid={!isValidPricingField("medianOffset", medianOffset)}
        bind:value={medianOffset}
      />
    </label>
  {/if}

  <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
    {#if !marketBusy && remainingMarketCount > 0}
      <button
        type="button"
        class="btn-secondary btn-sm"
        data-workbench-load-market
        onclick={onLoadMarket}
      >
        {t("workbench.loadMarket", { count: remainingMarketCount })}
      </button>
    {/if}
    {#if marketTotal > 0}
      <span
        class="text-xs text-text-muted"
        data-workbench-price-progress="{marketDone}/{marketTotal}"
      >
        {t(marketTotal === 1 ? "workbench.marketProgressOne" : "workbench.marketProgressOther", {
          done: marketDone,
          total: marketTotal,
        })}
      </span>
    {/if}
    {#if marketBusy}
      <button
        type="button"
        class="btn-secondary btn-sm"
        data-workbench-price-stop
        onclick={onStopMarket}
      >
        {t("workbench.stopLoadingMarket")}
      </button>
    {/if}
    <button
      type="button"
      class="btn-secondary btn-sm gap-1"
      data-workbench-pricing-advanced
      aria-expanded={guardsShown}
      aria-controls="{hintId}-guards"
      onclick={() => (advanced = !guardsShown)}
    >
      <span aria-hidden="true">{guardsShown ? "▾" : "▸"}</span>
      <span>{t("settings.categoryAdvanced")} ·</span>
      <span data-workbench-guards-status>
        {t(
          !guardsValid
            ? "workbench.damping.statusInvalid"
            : guardsDefault
              ? "workbench.damping.statusDefault"
              : "workbench.damping.statusChanged",
        )}
      </span>
    </button>
    {#if !guardsDefault}
      <button
        type="button"
        class="btn-secondary btn-sm"
        data-workbench-guards-reset
        onclick={resetGuards}
      >
        {t("workbench.damping.reset")}
      </button>
    {/if}
  </div>

  <fieldset
    id="{hintId}-guards"
    hidden={!guardsShown}
    class="min-w-0 basis-full rounded-[var(--radius-md)] border border-border p-3"
  >
    <legend class="px-1 font-display text-xs uppercase tracking-[0.06em] text-text-secondary">
      {t("workbench.damping.title")}
    </legend>
    <div class="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <label class={GUARD_LABEL_CLASS} title={t("workbench.damping.minBelowHint")}>
        {t("workbench.damping.minBelow")}
        <span hidden id="{hintId}-minBelow">{t("workbench.damping.minBelowHint")}</span>
        <input
          aria-describedby="{hintId}-minBelow"
          class={PRICING_FIELD_CLASS}
          type="number"
          min="0"
          aria-invalid={!isValidPricingField("dampMinBelow", dampMinBelow)}
          bind:value={dampMinBelow}
        />
      </label>
      <label class={GUARD_LABEL_CLASS} title={t("workbench.damping.maxDropPercentHint")}>
        {t("workbench.damping.maxDropPercent")}
        <span hidden id="{hintId}-maxDropPercent">{t("workbench.damping.maxDropPercentHint")}</span>
        <input
          aria-describedby="{hintId}-maxDropPercent"
          class={PRICING_FIELD_CLASS}
          type="number"
          min="1"
          aria-invalid={!isValidPricingField("dampMaxPercent", dampMaxPercent)}
          bind:value={dampMaxPercent}
        />
      </label>
      <label class={GUARD_LABEL_CLASS} title={t("workbench.damping.maxDropPlatHint")}>
        {t("workbench.damping.maxDropPlat")}
        <span hidden id="{hintId}-maxDropPlat">{t("workbench.damping.maxDropPlatHint")}</span>
        <input
          aria-describedby="{hintId}-maxDropPlat"
          class={PRICING_FIELD_CLASS}
          type="number"
          min="1"
          aria-invalid={!isValidPricingField("dampMaxPlat", dampMaxPlat)}
          bind:value={dampMaxPlat}
        />
      </label>
      <label class={GUARD_LABEL_CLASS} title={t("workbench.damping.outlierPercentHint")}>
        {t("workbench.damping.outlierPercent")}
        <span hidden id="{hintId}-outlierPercent">{t("workbench.damping.outlierPercentHint")}</span>
        <input
          aria-describedby="{hintId}-outlierPercent"
          class={PRICING_FIELD_CLASS}
          type="number"
          min="0"
          max="99"
          data-workbench-outlier-percent
          aria-invalid={!isValidPricingField("outlierPercent", outlierPercentInput)}
          bind:value={outlierPercentInput}
        />
      </label>
      <label class={GUARD_LABEL_CLASS} title={t("workbench.damping.salesFloorPercentHint")}>
        {t("workbench.damping.salesFloorPercent")}
        <span hidden id="{hintId}-salesFloorPercent"
          >{t("workbench.damping.salesFloorPercentHint")}</span
        >
        <input
          aria-describedby="{hintId}-salesFloorPercent"
          class={PRICING_FIELD_CLASS}
          type="number"
          min="0"
          max="100"
          data-workbench-sales-floor-percent
          aria-invalid={!isValidPricingField("salesFloorPercent", salesFloorPercentInput)}
          bind:value={salesFloorPercentInput}
        />
      </label>
    </div>
  </fieldset>
</div>
