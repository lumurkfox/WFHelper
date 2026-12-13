<script lang="ts">
  import { tick } from "svelte";
  import type { MessageKey, Translator } from "../../lib/i18n.js";
  import {
    effectivePrice,
    rowBelowSalesFloor,
    rowHeldBySalesFloor,
    rowNeedsOverride,
    rowSalesFloorUnchecked,
    rowWarnings,
    type WorkbenchQueueRow,
  } from "../../lib/tradeWorkbench/queueModel.js";
  import { queueRowStatusText, type QueueRowStatus } from "../../lib/tradeWorkbench/queueTable.js";
  import { runErrorText } from "../../lib/tradeWorkbench/runResults.js";
  import type { WorkbenchDampingReason } from "../../lib/tradeWorkbench/pricingStrategies.js";
  import {
    ignoredListingsLabel,
    suggestionTooltip,
  } from "../../lib/tradeWorkbench/strategyLabels.js";
  import { FIELD_CLASS } from "./fieldStyles.js";

  interface Props {
    row: WorkbenchQueueRow;
    disabled: boolean;
    columnCount: number;
    spareDefault: number;
    staleSuggestion: boolean;
    status: QueueRowStatus;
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
    disabled,
    columnCount,
    spareDefault,
    staleSuggestion,
    status,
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

  const DAMPING_KEYS: Record<WorkbenchDampingReason, MessageKey> = {
    depth: "workbench.damping.depth",
    "max-drop": "workbench.damping.max-drop",
  };

  const warnings = $derived(
    checkingPrice
      ? []
      : rowWarnings(row, salesFloorPercent).filter(
          (warning) => warning === "low-liquidity" || warning === "no-listing-data",
        ),
  );
  const needsOverride = $derived(rowNeedsOverride(row));
  const fallbackPrice = $derived(effectivePrice({ ...row, manualPrice: null }));
  const median = $derived(row.salesMedian48h == null ? null : Math.round(row.salesMedian48h));
  const ignored = $derived(row.suggestion && ignoredListingsLabel(row.suggestion.inputs, t));

  const expanderId = $props.id();
  let expanded = $state(false);
  const overrides = $derived(
    [
      spareOverride != null && t("workbench.safety.keeping", { count: spareOverride }),
      isSetKept && t("workbench.safety.setKept"),
    ]
      .filter(Boolean)
      .join(" · "),
  );
  const reservationTitle = $derived(
    row.verdict.reservations
      .map((reservation) => {
        const count = reservation.params?.count;
        const label = t(reservation.reasonKey, count != null ? { count } : {});
        return `${label} (${reservation.quantity})${reservation.binding ? " *" : ""}`;
      })
      .join("\n"),
  );

  function numberInput(event: Event): number | null {
    const value = (event.currentTarget as HTMLInputElement).value.trim();
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  async function changeManualPrice(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    onManualPrice(row, numberInput(event));
    await tick();
    input.value = String(row.manualPrice ?? "");
  }
</script>

<tr
  class="border-b border-border/60 bg-surface-card/50 [&>td]:px-2 [&>td]:py-1.5"
  data-workbench-row={row.rowId}
>
  <td>
    <input
      type="checkbox"
      checked={row.selected}
      aria-label={row.item.displayName ?? row.itemName}
      data-workbench-select
      onchange={() => onToggleSelect(row)}
    />
  </td>
  <td class="min-w-32">
    <span class="truncate font-medium">{row.item.displayName ?? row.itemName}</span>
    {#if row.rank != null}
      <span class="ml-1 opacity-70">R{row.rank}</span>
    {/if}
    {#if warnings.length}
      <div class="text-xs text-text-muted">
        {warnings.map((warning) => t(`workbench.warning.${warning}`)).join(" · ")}
      </div>
    {/if}
  </td>
  <td class="text-right" title={reservationTitle}>
    <div class="whitespace-nowrap" data-workbench-row-safe>
      {row.verdict.total} / {row.verdict.safe}
    </div>
    <button
      type="button"
      data-workbench-row-protection
      aria-expanded={expanded}
      aria-controls={expanderId}
      {disabled}
      title={reservationTitle}
      class="whitespace-nowrap rounded px-1.5 py-0.5 text-xs hover:underline disabled:opacity-45 {isLocked
        ? 'bg-danger/25 text-danger'
        : row.verdict.reserved > 0
          ? 'bg-warning/20 text-warning'
          : 'text-text-muted hover:text-text-primary'}"
      onclick={() => (expanded = !expanded)}
    >
      {#if isLocked}
        {t("workbench.safety.locked")}
      {:else if row.verdict.reserved > 0}
        {t("workbench.row.reserved", { count: row.verdict.reserved })}
      {:else}
        {t("workbench.row.protect")}
      {/if}
    </button>
    {#if overrides}
      <div class="text-xs text-text-muted" data-workbench-row-overrides>{overrides}</div>
    {/if}
  </td>
  <td class="text-right">
    <input
      class="{FIELD_CLASS} py-1! text-right w-16"
      type="number"
      min="0"
      max={row.verdict.total}
      value={row.quantity}
      aria-label={t("browse.col.qty")}
      data-workbench-qty
      onchange={(event) => onQuantity(row, numberInput(event) ?? 0)}
    />
  </td>
  <td
    class="text-right"
    title={row.market?.spread != null
      ? t("workbench.row.spread", { spread: row.market.spread })
      : undefined}
  >
    {#if checkingPrice}
      <span class="text-text-muted">...</span>
    {:else if row.market?.lowestSell != null}
      <div>{row.market.lowestSell}p</div>
      <div class="text-xs text-text-muted">
        {t("workbench.row.liquidity", { count: row.market.activeSellers })}
      </div>
      {#if !staleSuggestion && ignored}<div class="text-xs text-text-muted">{ignored}</div>{/if}
    {:else}
      <span class="text-xs text-text-muted">{t("workbench.row.noMarketData")}</span>
    {/if}
  </td>
  <td class="text-right">
    {#if salesLoading}
      <span class="text-text-muted">...</span>
    {:else if median != null}
      {median}p
    {:else if rowSalesFloorUnchecked(row, salesFloorPercent, salesLoading)}
      <span class="text-xs text-text-muted">{t("workbench.row.salesFloorUnchecked")}</span>
    {/if}
  </td>
  <td class="text-right">
    <input
      class="{FIELD_CLASS} py-1! text-right w-20 placeholder:text-text-secondary {staleSuggestion
        ? 'placeholder:opacity-50 placeholder:line-through'
        : ''}"
      type="number"
      min="1"
      aria-label={t("workbench.table.price")}
      placeholder={String(fallbackPrice ?? "")}
      value={row.manualPrice ?? ""}
      title={staleSuggestion
        ? t("workbench.row.priceStale")
        : row.suggestion
          ? suggestionTooltip(row.suggestion, t)
          : undefined}
      data-workbench-price
      onchange={changeManualPrice}
    />
    {#if !staleSuggestion && row.suggestion?.damping}
      <div class="text-xs text-warning">{t(DAMPING_KEYS[row.suggestion.damping.reason])}</div>
    {/if}
  </td>
  <td class="min-w-28">
    <span
      data-workbench-row-status={status.kind}
      data-workbench-row-unchanged={status.kind === "unchanged" ? "" : undefined}
      data-workbench-row-change={status.kind === "update" ? "" : undefined}
      title={status.kind === "stale" ? t("workbench.row.priceStale") : undefined}
      class:text-danger={status.kind === "failed"}
      class:text-warning={["held", "needs-ok", "no-price"].includes(status.kind)}
      class:text-text-muted={[
        "unticked",
        "unchanged",
        "zero-qty",
        "protected",
        "cancelled",
        "not-sent",
        "stale",
      ].includes(status.kind)}>{queueRowStatusText(status, t)}</span
    >
    {#if status.kind === "failed" || status.kind === "not-sent"}
      {@const detail = runErrorText(status.progress, t)}
      <div class="line-clamp-2 max-w-56 text-xs text-text-muted" title={detail}>{detail}</div>
    {/if}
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
    {#if row.quantity > 0 && median != null && rowBelowSalesFloor(row, salesFloorPercent)}
      <label
        class="flex items-center gap-1 text-xs text-danger"
        title={t("workbench.row.confirmSalesHint", { percent: salesFloorPercent, median })}
      >
        <input
          type="checkbox"
          checked={!rowHeldBySalesFloor(row, salesFloorPercent)}
          data-workbench-confirm-sales
          onchange={(event) => onconfirmsales(row, event.currentTarget.checked)}
        />
        {t("workbench.row.confirmSales")}
      </label>
    {/if}
  </td>
</tr>

{#if expanded}
  <tr id={expanderId} data-workbench-row-expander={row.rowId} class="border-b border-border">
    <td colspan={columnCount} class="px-4 py-2">
      <div class="flex flex-wrap items-center gap-4 text-xs">
        <button
          type="button"
          data-workbench-lock
          aria-pressed={isLocked}
          {disabled}
          class="rounded-[var(--radius-sm)] border border-border px-2 py-1 disabled:opacity-45 {isLocked
            ? 'bg-danger/25 text-danger'
            : 'bg-surface-hover'}"
          title={t("workbench.safety.lockHint")}
          onclick={() => onToggleLock(row)}
        >
          {t(isLocked ? "workbench.safety.locked" : "workbench.safety.lock")}
        </button>
        <div>
          <label class="flex items-center gap-2 text-text-muted">
            {t("workbench.safety.sparePlaceholder")}
            <input
              class="{FIELD_CLASS} py-1! text-right w-16"
              data-workbench-spare
              {disabled}
              aria-describedby="{expanderId}-hint"
              type="number"
              min="0"
              title={t("workbench.safety.spareHint")}
              value={spareOverride ?? ""}
              onchange={(event) => onSpare(row, numberInput(event))}
            />
          </label>
          <p id="{expanderId}-hint" class="m-0 mt-1 text-text-muted">
            {t("workbench.safety.spareDefaultFallback", { count: spareDefault })}
          </p>
        </div>
        {#if canSetKeep}
          <button
            type="button"
            data-workbench-set-keep
            aria-pressed={isSetKept}
            {disabled}
            class="rounded-[var(--radius-sm)] border border-border px-2 py-1 disabled:opacity-45 {isSetKept
              ? 'bg-warning/25 text-warning'
              : 'bg-surface-hover'}"
            title={t("workbench.safety.setKeepHint")}
            onclick={() => onToggleSetKeep(row)}
          >
            {t("workbench.safety.setKeep")}
          </button>
        {/if}
        {#if row.verdict.reservations.length > 0}
          <ul class="list-disc pl-4 text-text-secondary">
            {#each row.verdict.reservations as reservation}
              {@const label = t(reservation.reasonKey, reservation.params)}
              <li data-workbench-row-reason>
                {reservation.params?.count === reservation.quantity
                  ? label
                  : `${label} (${reservation.quantity})`}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </td>
  </tr>
{/if}
