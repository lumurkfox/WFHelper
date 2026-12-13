<script lang="ts">
  import { untrack } from "svelte";
  import {
    applyFrozenOrder,
    hasStaleSuggestion,
    rowStatus,
    sortQueueRowIds,
    type QueueSort,
    type RunRows,
  } from "../../lib/tradeWorkbench/queueTable.js";
  import type { Translator } from "../../lib/i18n.js";
  import { setRootOf } from "../../lib/inventory/fullSets.js";
  import type { InventorySafetySettings } from "../../lib/inventory/safetyRules.js";
  import {
    rowSafetyKey,
    type WorkbenchQueueRow as QueueRow,
  } from "../../lib/tradeWorkbench/queueModel.js";
  import WorkbenchQueueRow from "./WorkbenchQueueRow.svelte";

  interface Props {
    totalCount: number;
    queueSummary: (shown: number) => string;
    rows: readonly QueueRow[];
    filteredRows: readonly QueueRow[];
    selectFiltered: (next: (row: QueueRow) => boolean) => void;
    pricingSettled: boolean;
    pricesStale: boolean;
    runRows: RunRows;
    ordersReady: boolean;
    inventorySafety: InventorySafetySettings;
    disabled: boolean;
    t: Translator;
    toggleSelect: (row: QueueRow) => void;
    changeQuantity: (row: QueueRow, quantity: number) => void;
    changeManualPrice: (row: QueueRow, price: number | null) => void;
    acknowledgeOverride: (row: QueueRow) => void;
    salesFloorPercent: number;
    checkingPriceIds: ReadonlySet<string>;
    salesLoading: (row: QueueRow) => boolean;
    confirmSalesFloor: (row: QueueRow, checked: boolean) => void;
    changeLock: (row: QueueRow) => void;
    changeSetKeep: (row: QueueRow) => void;
    changeSpare: (row: QueueRow, spare: number | null) => void;
  }

  const {
    totalCount,
    queueSummary,
    rows,
    filteredRows,
    selectFiltered,
    pricingSettled,
    pricesStale,
    runRows,
    ordersReady,
    inventorySafety,
    disabled,
    t,
    toggleSelect,
    changeQuantity,
    changeManualPrice,
    acknowledgeOverride,
    salesFloorPercent,
    checkingPriceIds,
    salesLoading,
    confirmSalesFloor,
    changeLock,
    changeSetKeep,
    changeSpare,
  }: Props = $props();

  const PAGE_SIZE = 100;
  const columns = [
    ["item", "common.item"],
    ["have", "workbench.table.have"],
    ["quantity", "browse.col.qty"],
    ["lowest", "workbench.table.lowest"],
    ["median", "workbench.table.median"],
    ["price", "workbench.table.price"],
    ["status", "browse.status"],
  ] as const;
  const context = $derived({
    salesFloorPercent,
    ordersReady,
    checkingPriceIds,
    pricesStale,
    runRows,
  });
  let sort = $state<QueueSort>({ key: "default", direction: "desc" });
  let orderIds = $state.raw<string[]>([]);
  let limit = $state(PAGE_SIZE);
  const orderedRows = $derived(applyFrozenOrder(filteredRows, orderIds));
  const visibleRows = $derived(orderedRows.slice(0, limit));
  const nextCount = $derived(Math.min(PAGE_SIZE, orderedRows.length - visibleRows.length));
  const ticked = $derived(filteredRows.filter((row) => row.selected).length);
  const allTicked = $derived(ticked > 0 && ticked === filteredRows.length);
  const tickLabel = $derived(t("workbench.table.tickAll", { count: filteredRows.length }));

  function sortRows(): void {
    orderIds = sortQueueRowIds(rows, sort, context);
  }

  // Only the loading transition should trigger a new order. Edits keep their positions.
  $effect(() => {
    if (pricingSettled) untrack(sortRows);
  });

  function sortBy(key: QueueSort["key"]): void {
    sort = { key, direction: sort.key === key && sort.direction === "asc" ? "desc" : "asc" };
    sortRows();
  }

  export function isVisible(rowId: string): boolean {
    return visibleRows.some((row) => row.rowId === rowId);
  }

  export function reveal(rowId: string): void {
    const index = orderedRows.findIndex((row) => row.rowId === rowId);
    limit = Math.max(limit, index + 1);
  }
</script>

{#if totalCount === 0}
  <p class="py-6 text-center text-sm text-text-muted" data-workbench-empty>
    {t("workbench.queueEmpty")}
  </p>
{:else}
  <div class="text-xs text-text-muted">
    {queueSummary(visibleRows.length)}
  </div>
  <table class="w-full shrink-0 text-left text-sm tabular-nums" data-workbench-queue>
    <thead class="text-xs uppercase tracking-wide text-text-muted">
      <tr>
        <th scope="col" class="sticky -top-3 z-10 bg-surface-card px-2 py-1.5">
          <input
            type="checkbox"
            data-workbench-select-all-header
            aria-label={tickLabel}
            title={tickLabel}
            disabled={!filteredRows.length}
            checked={allTicked}
            indeterminate={ticked > 0 && !allTicked}
            onchange={(event) => {
              const checked = event.currentTarget.checked;
              selectFiltered(() => checked);
            }}
          />
        </th>
        {#each columns as [key, label] (key)}
          {@const active = sort.key === key}
          <th
            scope="col"
            class="sticky -top-3 z-10 bg-surface-card px-2 py-1.5"
            class:text-right={key !== "item" && key !== "status"}
            title={key === "have" ? t("workbench.table.haveHint") : undefined}
            aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
          >
            <button
              type="button"
              class="w-full text-inherit uppercase hover:text-text-primary"
              style="text-align: inherit"
              onclick={() => sortBy(key)}
            >
              {t(label)}
              {#if active}<span aria-hidden="true">{sort.direction === "asc" ? "↑" : "↓"}</span
                >{/if}
            </button>
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#each visibleRows as row (row.rowId)}
        <WorkbenchQueueRow
          {row}
          {disabled}
          columnCount={columns.length + 1}
          spareDefault={inventorySafety.spareDefault}
          staleSuggestion={hasStaleSuggestion(row, context.pricesStale)}
          status={rowStatus(row, context)}
          canSetKeep={row.item.inventoryGroup === "full_sets"}
          isLocked={inventorySafety.locks.includes(rowSafetyKey(row))}
          isSetKept={inventorySafety.setKeep.includes(setRootOf(row.item.internalName))}
          spareOverride={inventorySafety.spares[rowSafetyKey(row)] ?? null}
          {t}
          onToggleSelect={toggleSelect}
          onQuantity={changeQuantity}
          onManualPrice={changeManualPrice}
          onOverride={acknowledgeOverride}
          {salesFloorPercent}
          checkingPrice={checkingPriceIds.has(row.rowId)}
          salesLoading={salesLoading(row)}
          onconfirmsales={confirmSalesFloor}
          onToggleLock={changeLock}
          onToggleSetKeep={changeSetKeep}
          onSpare={changeSpare}
        />
      {/each}
    </tbody>
  </table>
  {#if nextCount > 0}
    <button
      type="button"
      class="btn-secondary btn-sm self-center"
      data-workbench-show-more
      onclick={() => (limit += PAGE_SIZE)}
    >
      {t(nextCount === 1 ? "workbench.table.showMoreOne" : "workbench.table.showMoreOther", {
        count: nextCount,
      })}
    </button>
  {/if}
{/if}
