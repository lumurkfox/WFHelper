<script lang="ts">
  import type { MessageKey, Translator } from "../../lib/i18n.js";
  import {
    effectivePrice,
    rowBelowSalesFloor,
    rowHeldBySalesFloor,
    rowListedUnchanged,
    rowNeedsOverride,
    rowSalesFloorUnchecked,
    rowWarnings,
    type WorkbenchQueueRow,
    type WorkbenchQueueWarning,
  } from "../../lib/tradeWorkbench/queueModel.js";
  import type { WorkbenchDampingReason } from "../../lib/tradeWorkbench/pricingStrategies.js";
  import {
    ignoredListingsLabel,
    suggestionTooltip,
  } from "../../lib/tradeWorkbench/strategyLabels.js";

  interface Props {
    row: WorkbenchQueueRow;
    ordersReady: boolean;
    /** Set-keep only applies to assembled-set rows. */
    canSetKeep: boolean;
    isLocked: boolean;
    isSetKept: boolean;
    spareOverride: number | null;
    t: Translator;
    onToggleSelect: (row: WorkbenchQueueRow) => void;
    onQuantity: (row: WorkbenchQueueRow, quantity: number) => void;
    onManualPrice: (row: WorkbenchQueueRow, price: number | null) => void;
    onOverride: (row: WorkbenchQueueRow) => void;
    salesFloorPercent: number;
    checkingPrice: boolean;
    salesLoading: boolean;
    onconfirmsales: (row: WorkbenchQueueRow, checked: boolean) => void;
    onToggleLock: (row: WorkbenchQueueRow) => void;
    onToggleSetKeep: (row: WorkbenchQueueRow) => void;
    onSpare: (row: WorkbenchQueueRow, spare: number | null) => void;
  }

  const {
    row,
    ordersReady,
    canSetKeep,
    isLocked,
    isSetKept,
    spareOverride,
    t,
    onToggleSelect,
    onQuantity,
    onManualPrice,
    onOverride,
    salesFloorPercent,
    checkingPrice,
    salesLoading,
    onconfirmsales,
    onToggleLock,
    onToggleSetKeep,
    onSpare,
  }: Props = $props();

  const WARNING_KEYS: Record<WorkbenchQueueWarning, MessageKey> = {
    "no-listing-data": "workbench.warning.no-listing-data",
    "low-liquidity": "workbench.warning.low-liquidity",
    "no-price": "workbench.warning.no-price",
    "below-sales": "workbench.warning.below-sales",
    "override-needed": "workbench.warning.override-needed",
    "fully-protected": "workbench.warning.fully-protected",
  };

  const DAMPING_KEYS: Record<WorkbenchDampingReason, MessageKey> = {
    depth: "workbench.damping.depth",
    "max-drop": "workbench.damping.max-drop",
  };

  const warnings = $derived.by(() => {
    const all = rowWarnings(row, salesFloorPercent);
    return checkingPrice
      ? all.filter((warning) => warning !== "no-listing-data" && warning !== "no-price")
      : all;
  });
  const needsOverride = $derived(rowNeedsOverride(row));
  const price = $derived(effectivePrice(row));
  const listedChange = $derived.by(() => {
    const order = row.existingOrder;
    if (!order) return "";
    const priceChanged = price != null && order.platinum !== price;
    const quantityChanged = order.quantity !== row.quantity;
    if (!priceChanged && !quantityChanged) return "";

    const parts = [
      priceChanged
        ? t("workbench.row.listedPriceChange", { from: order.platinum, to: price })
        : t("workbench.row.listed", { price: order.platinum }),
    ];
    if (quantityChanged) {
      parts.push(
        t("workbench.row.listedQuantityChange", { from: order.quantity, to: row.quantity }),
      );
    }
    return parts.join(" · ");
  });
  const median = $derived(row.salesMedian48h == null ? null : Math.round(row.salesMedian48h));
  const ignored = $derived(row.suggestion && ignoredListingsLabel(row.suggestion.inputs, t));

  const reservationTitle = $derived(
    row.verdict.reservations
      .map((reservation) => {
        const count = reservation.params?.count;
        const label = t(reservation.reasonKey, count != null ? { count } : {});
        return `${label} (${reservation.quantity})${reservation.binding ? " *" : ""}`;
      })
      .join("\n"),
  );

  const FIELD_CLASS =
    "rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] " +
    "bg-[var(--ui-control-bg)] px-2 py-1 text-right text-sm text-text-primary outline-none " +
    "focus:border-accent-dim";

  function numberInput(event: Event): number | null {
    const value = (event.currentTarget as HTMLInputElement).value.trim();
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
</script>

<div
  class="grid grid-cols-[auto_1fr_auto_auto_auto_auto_auto] items-center gap-3 rounded-[var(--radius-md)] border border-border/60 bg-surface-card px-3 py-2 text-sm"
  data-workbench-row={row.rowId}
>
  <input
    type="checkbox"
    checked={row.selected}
    data-workbench-select
    onchange={() => onToggleSelect(row)}
  />

  <div class="min-w-0">
    <span class="truncate font-medium">{row.item.displayName ?? row.itemName}</span>
    {#if row.rank != null}
      <span class="ml-1 opacity-70">R{row.rank}</span>
    {/if}
    {#if row.existingOrder}
      <span class="ml-2 text-xs opacity-70">
        {#if rowListedUnchanged(row, ordersReady)}
          <span data-workbench-row-unchanged>{t("workbench.row.listedUnchanged")}</span>
        {:else if listedChange}
          <span data-workbench-row-change>{listedChange}</span>
        {:else}
          {t("workbench.row.listed", { price: row.existingOrder.platinum })}
        {/if}
      </span>
    {/if}
    {#if checkingPrice}
      <div class="text-xs text-text-muted">{t("workbench.row.checkingPrice")}</div>
    {/if}
    {#if warnings.length > 0}
      <div class="text-xs text-warning">
        {warnings.map((warning) => t(WARNING_KEYS[warning])).join(" · ")}
      </div>
    {/if}
  </div>

  <div class="text-right" title={reservationTitle}>
    <span>{row.verdict.safe}</span><span class="opacity-60">/{row.verdict.total}</span>
    {#if row.verdict.reserved > 0}
      <span
        class="ml-1 rounded bg-warning/20 px-1.5 py-0.5 text-xs text-warning"
        title={reservationTitle}
      >
        {t("workbench.row.reserved", { count: row.verdict.reserved })}
      </span>
    {/if}
  </div>

  <div class="flex items-center gap-2">
    <input
      class="{FIELD_CLASS} w-16"
      type="number"
      min="0"
      max={row.verdict.total}
      value={row.quantity}
      data-workbench-qty
      onchange={(event) => onQuantity(row, numberInput(event) ?? 0)}
    />
    {#if needsOverride}
      <label class="flex items-center gap-1 text-xs text-danger" title={reservationTitle}>
        <input
          type="checkbox"
          checked={row.overrideAcknowledged}
          onchange={() => onOverride(row)}
        />
        {t("workbench.row.override")}
      </label>
    {/if}
    {#if median != null && rowBelowSalesFloor(row, salesFloorPercent)}
      <label class="flex items-center gap-1 text-xs text-danger">
        <input
          type="checkbox"
          checked={!rowHeldBySalesFloor(row, salesFloorPercent)}
          data-workbench-confirm-sales
          onchange={(event) => onconfirmsales(row, event.currentTarget.checked)}
        />
        {t("workbench.row.confirmSales", { median })}
      </label>
    {/if}
  </div>

  <div class="text-right text-xs opacity-80">
    {#if row.market}
      <div>{t("workbench.row.lowest", { price: row.market.lowestSell ?? 0 })}</div>
      <div>
        {t("workbench.row.liquidity", { count: row.market.activeSellers })}
        {#if row.market.spread != null}
          · {t("workbench.row.spread", { spread: row.market.spread })}
        {/if}
      </div>
    {:else}
      <span class="opacity-50">{checkingPrice ? "…" : t("workbench.row.noMarketData")}</span>
    {/if}
    {#if median != null}
      <div>{t("workbench.row.median48h", { price: median })}</div>
    {:else if rowSalesFloorUnchecked(row, salesFloorPercent, salesLoading)}
      <div class="opacity-70">{t("workbench.row.salesFloorUnchecked")}</div>
    {/if}
    {#if ignored}
      <div class="opacity-70">{ignored}</div>
    {/if}
  </div>

  <div class="flex items-center gap-1">
    {#if row.suggestion?.price != null}
      <span class="text-xs opacity-70" title={suggestionTooltip(row.suggestion, t)}>
        {row.suggestion.price}p ({Math.round(row.suggestion.confidence * 100)}%)
        {#if row.suggestion.damping}
          <span class="text-warning">{t(DAMPING_KEYS[row.suggestion.damping.reason])}</span>
        {/if}
      </span>
    {/if}
    <input
      class="{FIELD_CLASS} w-20"
      type="number"
      min="1"
      placeholder={row.suggestion?.price != null ? String(row.suggestion.price) : ""}
      value={row.manualPrice ?? ""}
      data-workbench-price
      onchange={(event) => onManualPrice(row, numberInput(event))}
    />
    <span class="text-xs opacity-60">{price != null ? `${price}p` : "-"}</span>
  </div>

  <div class="flex items-center gap-1 text-xs">
    <button
      type="button"
      class="rounded-[var(--radius-sm)] border border-border px-2 py-1 {isLocked
        ? 'bg-danger/25 text-danger'
        : 'bg-surface-hover'}"
      title={t("workbench.safety.lockHint")}
      onclick={() => onToggleLock(row)}
    >
      {t(isLocked ? "workbench.safety.locked" : "workbench.safety.lock")}
    </button>
    <!-- No placeholder: "spare"/"Reserve" clip inside the field, so the label
         lives in the tooltip and the accessible name instead. -->
    <input
      class="{FIELD_CLASS} w-16"
      type="number"
      min="0"
      aria-label={t("workbench.safety.sparePlaceholder")}
      title={t("workbench.safety.spareHint")}
      value={spareOverride ?? ""}
      onchange={(event) => onSpare(row, numberInput(event))}
    />
    {#if canSetKeep}
      <button
        type="button"
        class="rounded-[var(--radius-sm)] border border-border px-2 py-1 {isSetKept
          ? 'bg-warning/25 text-warning'
          : 'bg-surface-hover'}"
        title={t("workbench.safety.setKeepHint")}
        onclick={() => onToggleSetKeep(row)}
      >
        {t("workbench.safety.setKeep")}
      </button>
    {/if}
  </div>
</div>
