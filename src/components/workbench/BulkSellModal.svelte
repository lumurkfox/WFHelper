<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";

  import WorkbenchQueueRow from "./WorkbenchQueueRow.svelte";
  import WorkbenchReview from "./WorkbenchReview.svelte";
  import ModalShell from "../ModalShell.svelte";
  import { parsedItems, wfmItems } from "../../stores/data.js";
  import {
    inventorySafety,
    inventorySafetyContext,
    resetInventorySafety,
    setItemSpare,
    setSpareDefault,
    toggleSafetyLock,
    toggleSetKeep,
  } from "../../stores/inventorySafety.js";
  import { inventorySelection } from "../../stores/inventorySelection.js";
  import { setMarketViewState } from "../../stores/market.js";
  import { relicDb } from "../../stores/relics.js";
  import { safeToList, SAFETY_REASON_KEYS } from "../../lib/inventory/safetyRules.js";
  import { setRootOf } from "../../lib/inventory/fullSets.js";
  import { confirmWithDialog, invoke, tradeInvoke } from "../../lib/ipc.js";
  import { locale, tr, type MessageKey } from "../../lib/i18n.js";
  import { numOrUndef } from "../../lib/numberInput.js";
  import {
    createApplyGeneration,
    createDebouncedRunner,
    resolvePostMarketLoadAction,
  } from "../../lib/tradeWorkbench/liveApply.js";
  import { fetchRowBook } from "../../lib/tradeWorkbench/rowBook.js";
  import {
    DEFAULT_DAMPING_RULE,
    isMedianStrategy,
    normalizeGuardPercent,
    WORKBENCH_STRATEGY_IDS,
    type StrategyConfig,
  } from "../../lib/tradeWorkbench/pricingStrategies.js";
  import { workbenchMedianLoader } from "../../lib/tradeWorkbench/medianReference.js";
  import {
    acknowledgeRowOverride,
    acknowledgeSalesFloor,
    applyStrategy,
    attachExistingOrders,
    attachMarketData,
    bindingReasonKeys,
    buildPlanFromRows,
    buildSelectedQueueRows,
    captureSafetySnapshot,
    clearSalesFloorAcknowledgement,
    DEFAULT_SALES_FLOOR_PERCENT,
    filterQueueRows,
    heldSelectedRows,
    loadQueueMarketData,
    loadSalesReferencesForApply,
    mergeQueueRows,
    overrideNeededCount,
    planTotals,
    pricingLoadsPending,
    resolveListBlockedReason,
    rowNeedsOverride,
    rowSalesFloorUnchecked,
    rowSafetyKey,
    rowsMissingSalesReference,
    rowsNeedingMarketData,
    rowsNeedingSalesMedianReload,
    salesMedianWriteIds,
    setRowManualPrice,
    setRowQuantity,
    unpricedHiddenCount,
    unpricedSelectedRows,
    type QueueListedFilter,
    type WorkbenchQueueRow as QueueRow,
  } from "../../lib/tradeWorkbench/queueModel.js";
  import {
    markQueueMarketFetched,
    readCachedQueuePricingSettings,
    readCachedQueueRows,
    writeCachedQueuePricingSettings,
    writeCachedQueueRows,
  } from "../../lib/tradeWorkbench/queueCache.js";
  import { STRATEGY_KEYS } from "../../lib/tradeWorkbench/strategyLabels.js";
  import { setWorkbenchState, workbenchState } from "../../lib/tradeWorkbench/workbenchState.js";
  import {
    type WorkbenchPlanValidation,
    type WorkbenchReviewClassification,
    type WorkbenchReviewReport,
    type WorkbenchRowProgress,
    type WorkbenchState,
    type WorkbenchStopReason,
  } from "../../../config/shared/tradeWorkbenchTypes.js";
  import type { WfmOrder } from "../../types/market.js";

  interface Props {
    onClose: () => void;
  }

  const { onClose }: Props = $props();

  const t = $derived($tr);

  const PLAN_ERROR_KEYS: Record<NonNullable<WorkbenchPlanValidation["planError"]>, MessageKey> = {
    empty: "workbench.planError.empty",
    "too-many-rows": "workbench.planError.too-many-rows",
    "duplicate-row-ids": "workbench.planError.duplicate-row-ids",
  };

  const ROW_ERROR_KEYS: Record<
    NonNullable<WorkbenchPlanValidation["rows"][number]["reason"]>,
    MessageKey
  > = {
    "missing-safety": "workbench.rowError.missing-safety",
    "over-safe": "workbench.rowError.over-safe",
    "over-total": "workbench.rowError.over-total",
    "bad-quantity": "workbench.rowError.bad-quantity",
    "bad-price": "workbench.rowError.bad-price",
    "missing-order-id": "workbench.rowError.missing-order-id",
  };

  const STOP_REASON_KEYS: Record<WorkbenchStopReason, MessageKey> = {
    completed: "workbench.stopReason.completed",
    cancelled: "workbench.stopReason.cancelled",
    "order-limit": "workbench.stopReason.order-limit",
    auth: "workbench.stopReason.auth",
    error: "workbench.stopReason.error",
  };

  const ROW_STATUS_KEYS: Record<WorkbenchRowProgress["status"], MessageKey> = {
    pending: "workbench.rowStatus.pending",
    "in-flight": "workbench.rowStatus.in-flight",
    done: "workbench.rowStatus.done",
    failed: "workbench.rowStatus.failed",
    cancelled: "workbench.rowStatus.cancelled",
    blocked: "workbench.rowStatus.blocked",
  };

  // Rows named one by one in the confirm dialog; main truncates the message.
  const CONFIRM_ROW_PREVIEW = 8;

  // Display only. Bulk ticks cover every filtered row, not this slice.
  const QUEUE_DISPLAY_CAP = 100;

  const FIELD_CLASS =
    "rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] " +
    "bg-[var(--ui-control-bg)] px-2 py-1.5 text-sm text-text-primary outline-none " +
    "focus:border-accent-dim";
  const PRICING_FIELD_CLASS = FIELD_CLASS + " w-20 aria-[invalid=true]:border-danger!";
  const LABEL_CLASS =
    "flex flex-col gap-1 font-display text-xs uppercase tracking-[0.04em] text-text-muted";

  const safetyCtx = $derived($inventorySafetyContext);

  let rows = $state<QueueRow[]>([]);
  let filter = $state("");
  let minPlat = $state<number | null>(null);
  let maxPlat = $state<number | null>(null);
  let listedFilter = $state<QueueListedFilter>("all");
  let myOrders = $state<WfmOrder[]>([]);
  /** False until a fetch of our own orders succeeded; every row would otherwise
   *  be planned as a create and duplicate whatever is already listed. */
  let ordersReady = $state(false);
  let ordersBusy = $state(false);
  let ownUserName = $state<string | null>(null);
  const checkingPriceIds = new SvelteSet<string>();
  let marketBusy = $state(false);
  let marketDone = $state(0);
  let marketTotal = $state(0);
  let marketFailedRowIds = $state<readonly string[]>([]);
  let marketAbort = false;
  let destroyed = false;
  let reviewReport = $state<WorkbenchReviewReport | null>(null);
  let reviewBusy = $state(false);
  let rejectedValidation = $state<WorkbenchPlanValidation | null>(null);
  let lastError = $state<string | null>(null);
  let loggedIn = $state(true);
  let showLegend = $state(false);

  // Captured at init: the persist effect below flushes on mount, so it would
  // overwrite the cache with the empty starting rows before the async open reads it.
  const restoredRows = readCachedQueueRows();
  const restoredPricing = readCachedQueuePricingSettings();
  let queueBuilt = $state(false);

  let strategyId = $state(restoredPricing.strategyId);
  let percentOffset = $state(restoredPricing.percentOffset);
  let averageCount = $state(restoredPricing.averageCount);
  let averageThreshold = $state(restoredPricing.averageThreshold);
  let marginCost = $state(restoredPricing.marginCost);
  let marginPercent = $state(restoredPricing.marginPercent);
  let medianOffset = $state(restoredPricing.medianOffset);
  let medianLoads = $state(0);
  let salesLoads = $state(0);
  let liveApplyPending = $state(false);
  const liveApply = createDebouncedRunner(() => applyLive(), {
    onPendingChange: (pending) => (liveApplyPending = pending),
  });
  const liveApplyGeneration = createApplyGeneration();
  // Per row the newest apply wins, so a slow median load never overwrites a later one.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const rowApplyTokens = new Map<string, number>();
  // Sales references stay relevant across strategy changes.
  const salesLoadTokens = new SvelteMap<string, Promise<void>>();
  const rowsAwaitingSalesBatch = new SvelteSet<string>();
  let applyCounter = 0;
  let dampMinBelow = $state(restoredPricing.dampMinBelow);
  let dampMaxPercent = $state(restoredPricing.dampMaxPercent);
  let dampMaxPlat = $state(restoredPricing.dampMaxPlat);
  let outlierPercentInput = $state(restoredPricing.outlierPercentInput);
  let salesFloorPercentInput = $state(restoredPricing.salesFloorPercentInput);

  const salesFloorPercent = $derived(
    normalizeGuardPercent(salesFloorPercentInput, DEFAULT_SALES_FLOOR_PERCENT),
  );
  const dampingRule = $derived({
    minListingsBelow: dampMinBelow,
    maxDropPercent: dampMaxPercent,
    maxDropPlat: dampMaxPlat,
    outlierPercent: normalizeGuardPercent(outlierPercentInput, DEFAULT_DAMPING_RULE.outlierPercent),
  });

  const liveConfig = $derived(strategyConfig());
  // Books can arrive while a number input is temporarily empty.
  const pricingInputsValid = $derived(
    Object.entries(liveConfig).every(([key, value]) => key === "id" || Number.isFinite(value)) &&
      [
        dampMinBelow,
        dampMaxPercent,
        dampMaxPlat,
        outlierPercentInput,
        salesFloorPercentInput,
      ].every(Number.isFinite),
  );
  const pricingPending = $derived(
    pricingLoadsPending({
      medianLoads,
      salesLoads,
      awaitingSales: rowsAwaitingSalesBatch.size,
      applyPending: liveApplyPending,
      marketLoading: marketBusy,
      inputsInvalid: !pricingInputsValid,
    }),
  );
  const liveApplyKey = $derived(JSON.stringify([liveConfig, dampingRule, pricingInputsValid]));
  let previousApplyKey: string | undefined;
  $effect(() => {
    const key = liveApplyKey;
    // openQueue prices the initial selection once the rows are ready.
    if (previousApplyKey !== undefined && previousApplyKey !== key) {
      untrack(liveApply.schedule);
    }
    previousApplyKey = key;
  });

  const queueFilter = $derived({
    text: filter,
    plat: { min: numOrUndef(minPlat) ?? null, max: numOrUndef(maxPlat) ?? null },
    listed: listedFilter,
  });
  const filteredRows = $derived(filterQueueRows(rows, queueFilter));
  const visibleRows = $derived(filteredRows.slice(0, QUEUE_DISPLAY_CAP));
  const noPriceHidden = $derived(unpricedHiddenCount(rows, queueFilter));
  const selectedCount = $derived(rows.filter((row) => row.selected).length);
  const remainingMarketCount = $derived(rowsNeedingMarketData(rows).length);

  const totals = $derived(planTotals(rows, salesFloorPercent, ordersReady));
  const heldCount = $derived(heldSelectedRows(rows, salesFloorPercent).length);
  const uncheckedSalesCount = $derived(
    rows.filter(
      (row) =>
        row.selected &&
        row.quantity > 0 &&
        rowSalesFloorUnchecked(row, salesFloorPercent, salesLoading(row)),
    ).length,
  );
  const rejectedRows = $derived(
    (rejectedValidation?.rows ?? [])
      .filter((row) => !row.ok)
      .map((row) => ({
        ...row,
        name: rows.find((queued) => queued.rowId === row.rowId)?.itemName ?? row.rowId,
      })),
  );
  const unpricedCount = $derived(unpricedSelectedRows(rows).length);
  const mainState = $derived($workbenchState);
  const running = $derived(mainState?.phase === "running" || mainState?.phase === "cancelling");
  const reviewRequired = $derived(mainState?.reviewRequired === true);

  // Built once on open: the queue is the snapshot of what the user ticked, so a
  // later inventory push must not drop rows they are already pricing.
  onMount(() => {
    void openQueue();
  });

  // Survives a close/reopen for as long as the app runs, so reopening an
  // unchanged selection keeps its loaded order books and applied prices. Held
  // back until the queue exists, or a failed open would discard the cache.
  $effect(() => {
    if (queueBuilt) writeCachedQueueRows(rows);
  });

  $effect(() => {
    writeCachedQueuePricingSettings({
      strategyId,
      percentOffset,
      averageCount,
      averageThreshold,
      marginCost,
      marginPercent,
      medianOffset,
      dampMinBelow,
      dampMaxPercent,
      dampMaxPlat,
      outlierPercentInput,
      salesFloorPercentInput,
    });
  });

  function strategyConfig(): StrategyConfig {
    switch (strategyId) {
      case "percent-offset":
        return { id: "percent-offset", percent: percentOffset };
      case "bounded-cheapest-average":
        return {
          id: "bounded-cheapest-average",
          count: averageCount,
          thresholdPercent: averageThreshold,
        };
      case "target-margin":
        return { id: "target-margin", costPlat: marginCost, marginPercent };
      case "manual":
        return { id: "manual" };
      case "match-cheapest":
        return { id: "match-cheapest" };
      case "median-48h":
      case "median-90d":
        return { id: strategyId, offsetPlat: medianOffset };
      default:
        return { id: "cheapest-minus-one" };
    }
  }

  async function loadOwnOrders(): Promise<boolean> {
    ordersBusy = true;
    try {
      const ordersResult = await invoke("wfmGetOrders");
      if ("error" in ordersResult) {
        myOrders = [];
        ordersReady = false;
        lastError = ordersResult.error;
        return false;
      }
      myOrders = ordersResult.sell;
      ordersReady = true;
      return true;
    } finally {
      ordersBusy = false;
    }
  }

  /** Re-reads the account orders after a failed fetch and prices the queue against them. */
  async function retryOwnOrders(): Promise<void> {
    lastError = null;
    await refreshOrdersAndReprice();
  }

  async function openQueue(): Promise<void> {
    lastError = null;
    const session = await invoke("wfmGetSession");
    loggedIn = session.loggedIn;
    ownUserName = session.loggedIn ? session.userName : null;
    if (session.loggedIn) {
      await loadOwnOrders();
    } else {
      // Logged out is a standing state, not an error: the persistent hint
      // below owns it and the execute button stays disabled.
      myOrders = [];
      ordersReady = false;
    }
    // The existing order is always re-read from the fresh account orders, so a
    // carried row still reports what is listed right now.
    const built = buildSelectedQueueRows(
      $parsedItems,
      safetyCtx,
      $wfmItems,
      $inventorySelection,
      (uniqueName) => $relicDb?.byUniqueName[uniqueName]?.quality ?? null,
    ).map((row) => attachMarketData(row, null, null, myOrders));
    rows = mergeQueueRows(restoredRows, built);
    queueBuilt = true;
    if (destroyed) return;
    applyLive();
    void loadMarketForSelected();
  }

  /** Recompute verdicts against the live safety settings, keeping edits. */
  function refreshSafety(): void {
    rows = rows.map((row) => {
      const verdict = safeToList(row.item, safetyCtx);
      const next = { ...row, verdict };
      // setRowQuantity clamps to the new verdict's total on its own.
      return setRowQuantity(next, next.quantity);
    });
  }

  function replaceRow(next: QueueRow): void {
    const index = rows.findIndex((row) => row.rowId === next.rowId);
    if (index >= 0) rows[index] = next;
  }

  async function loadMarketForSelected(): Promise<void> {
    if (marketBusy) return;
    void loadSalesMedians(
      rowsMissingSalesReference(
        rows.filter((row) => row.selected),
        salesLoading,
      ),
    );
    const targets = rowsNeedingMarketData(rows);
    if (targets.length === 0) return;
    marketBusy = true;
    marketAbort = false;
    marketDone = 0;
    marketTotal = targets.length;
    for (const target of targets) checkingPriceIds.add(target.rowId);
    marketFailedRowIds = [];
    try {
      const summary = await loadQueueMarketData(targets, {
        isCancelled: () => marketAbort,
        isClosed: () => destroyed,
        fetchBook: fetchRowBook,
        onRow: (target, book) => {
          if (destroyed) return;
          checkingPriceIds.delete(target.rowId);
          marketDone += 1;
          const current = rows.find((row) => row.rowId === target.rowId);
          if (!current) return;
          if (book?.sell) rowsAwaitingSalesBatch.add(target.rowId);
          const config = liveConfig;
          claimRows([target.rowId]);
          let next = attachMarketData(current, book?.sell ?? null, book?.buy ?? null, myOrders);
          if (pricingInputsValid) {
            next = applyStrategy(
              next,
              config,
              ownUserName,
              dampingRule,
              workbenchMedianLoader.peek(config.id, next),
            );
          }
          replaceRow(next);
          if (book?.sell) markQueueMarketFetched();
        },
      });
      const postLoadAction = () =>
        resolvePostMarketLoadAction({
          strategyId: liveConfig.id,
          cancelled: marketAbort,
          closed: destroyed,
          inputsValid: pricingInputsValid,
        });
      const action = postLoadAction();
      if (action === "none") return;
      marketFailedRowIds = summary.failedRowIds;
      rowsAwaitingSalesBatch.clear();
      if (action === "apply-live") {
        applyLive();
        return;
      }
      const ids = new Set(targets.map((target) => target.rowId));
      if (action === "apply-targets") {
        await applyConfigToRows(liveConfig, ids, {
          isMarketCancelled: () => marketAbort,
          isSuperseded: liveApplyGeneration.current(),
        });
        if (postLoadAction() === "apply-live") applyLive();
      } else {
        void loadSalesMedians(
          rowsMissingSalesReference(
            rows.filter((row) => ids.has(row.rowId)),
            salesLoading,
          ),
        );
      }
    } finally {
      rowsAwaitingSalesBatch.clear();
      checkingPriceIds.clear();
      marketBusy = false;
    }
  }

  const marketFailedNames = $derived(
    rows.filter((row) => marketFailedRowIds.includes(row.rowId)).map((row) => row.itemName),
  );

  onDestroy(() => {
    marketAbort = true;
    destroyed = true;
    liveApply.cancel();
  });

  function claimRows(rowIds: Iterable<string>): number {
    const token = ++applyCounter;
    for (const rowId of rowIds) rowApplyTokens.set(rowId, token);
    return token;
  }

  function salesLoading(row: QueueRow): boolean {
    return salesLoadTokens.has(row.rowId) || rowsAwaitingSalesBatch.has(row.rowId);
  }

  async function loadSalesMedians(targets: QueueRow[], isCancelled?: () => boolean): Promise<void> {
    if (!targets.length) return;
    const ids = new Set(targets.map((row) => row.rowId));
    const stopped = () => destroyed || isCancelled?.() === true;
    const token = workbenchMedianLoader.load("median-48h", targets, stopped);
    for (const id of ids) salesLoadTokens.set(id, token);
    salesLoads += 1;
    try {
      await token;
      const medians = new SvelteMap<string, number>();
      for (const row of rows) {
        if (!ids.has(row.rowId)) continue;
        const reference = workbenchMedianLoader.peek("median-48h", row);
        if (reference) medians.set(row.rowId, reference.median);
      }
      const writeIds = salesMedianWriteIds(medians.keys(), salesLoadTokens, token, destroyed);
      if (!writeIds.size) return;
      rows = rows.map((row) => {
        const median = medians.get(row.rowId);
        return median != null && writeIds.has(row.rowId) ? { ...row, salesMedian48h: median } : row;
      });
    } finally {
      for (const id of ids) {
        if (salesLoadTokens.get(id) === token) salesLoadTokens.delete(id);
      }
      salesLoads -= 1;
      const reload = rowsNeedingSalesMedianReload(rows, ids, salesLoading, stopped(), destroyed);
      if (reload.length) void loadSalesMedians(reload);
    }
  }

  async function applyConfigToRows(
    config: StrategyConfig,
    rowIds: ReadonlySet<string>,
    {
      isMarketCancelled,
      isSuperseded,
    }: {
      isMarketCancelled?: () => boolean;
      isSuperseded?: () => boolean;
    },
  ): Promise<void> {
    const isCancelled = () =>
      destroyed || isMarketCancelled?.() === true || isSuperseded?.() === true;
    const token = claimRows(rowIds);
    const targets = rows.filter((row) => rowIds.has(row.rowId) && row.sellBook);
    if (config.id !== "median-48h" || !isMarketCancelled) {
      void loadSalesMedians(rowsMissingSalesReference(targets, salesLoading));
    }
    if (isMedianStrategy(config.id)) {
      medianLoads += 1;
      try {
        if (config.id === "median-48h") {
          await loadSalesReferencesForApply(targets, {
            getCurrentTargets: () =>
              rows.filter(
                (row) => rowIds.has(row.rowId) && rowApplyTokens.get(row.rowId) === token,
              ),
            loadTokens: salesLoadTokens,
            load: (pendingTargets) => loadSalesMedians(pendingTargets, isCancelled),
            isCancelled,
          });
        } else {
          await workbenchMedianLoader.load(config.id, targets, isCancelled);
        }
      } finally {
        medianLoads -= 1;
      }
    }
    if (isCancelled() || !pricingInputsValid) return;
    rows = rows.map((row) =>
      rowIds.has(row.rowId) && rowApplyTokens.get(row.rowId) === token
        ? applyStrategy(
            row,
            config,
            ownUserName,
            dampingRule,
            workbenchMedianLoader.peek(config.id, row),
          )
        : row,
    );
  }

  function applyLive(): void {
    const isSuperseded = liveApplyGeneration.start();
    if (!pricingInputsValid) return;
    const ids = new Set(rows.filter((row) => row.sellBook).map((row) => row.rowId));
    if (ids.size) void applyConfigToRows(liveConfig, ids, { isSuperseded });
  }

  function toggleSelect(row: QueueRow): void {
    replaceRow({ ...row, selected: !row.selected });
  }

  function selectFiltered(next: (row: QueueRow) => boolean): void {
    const ids = new Set(filteredRows.map((row) => row.rowId));
    rows = rows.map((row) => (ids.has(row.rowId) ? { ...row, selected: next(row) } : row));
  }

  /** Clears hidden rows too, or a filtered-out tick would still be listed. */
  function clearSelection(): void {
    rows = rows.map((row) => (row.selected ? { ...row, selected: false } : row));
  }

  function changeQuantity(row: QueueRow, quantity: number): void {
    replaceRow(setRowQuantity(row, quantity));
  }

  function changeManualPrice(row: QueueRow, price: number | null): void {
    replaceRow(setRowManualPrice(row, price));
  }

  function confirmSalesFloor(row: QueueRow, checked: boolean): void {
    replaceRow(
      checked ? acknowledgeSalesFloor(row, salesFloorPercent) : clearSalesFloorAcknowledgement(row),
    );
  }

  function acknowledgeOverride(row: QueueRow): void {
    if (row.overrideAcknowledged) {
      replaceRow({ ...row, overrideAcknowledged: false, overrideAcknowledgedAt: null });
      return;
    }
    const at = Date.now();
    const next = acknowledgeRowOverride(row, at);
    replaceRow(next);
    if (!rowNeedsOverride(next)) return;
    // Audit trail: the acknowledgement is journaled in the main process too.
    void invoke("workbenchAcknowledgeOverride", {
      planId: "queue",
      rowId: next.rowId,
      itemName: next.itemName,
      safeQuantity: next.verdict.safe,
      requestedQuantity: next.quantity,
      reasonKeys: bindingReasonKeys(next.verdict),
      acknowledgedAt: at,
    });
  }

  const reason = $derived(
    resolveListBlockedReason({
      reviewRequired,
      running,
      loggedIn,
      ordersBusy,
      ordersReady,
      marketBusy,
      marketDone,
      marketTotal,
      pricingInputsInvalid: !pricingInputsValid,
      pricingPending,
      unpricedCount,
      eligibleCount: totals.rows,
      selectedCount,
      heldCount,
      overrideNeededCount: overrideNeededCount(rows),
      unchangedCount: totals.unchangedRows,
    }),
  );

  const separator = $derived($locale === "zh" ? "，" : ", ");
  const queueSummary = $derived.by(() => {
    const total = rows.length;
    const shown = visibleRows.length;
    const summary = t(total === 1 ? "workbench.queueSummaryOne" : "workbench.queueSummaryOther", {
      total,
      selected: selectedCount,
    });
    return shown < total
      ? summary + separator + t("workbench.queueSummaryShown", { shown })
      : summary;
  });

  const nothingToList = $derived.by(() => {
    if (reason?.kind !== "nothing-to-list") return "";
    if (!reason.selectedCount) return t("workbench.blocked.tick");
    const parts = [];
    if (reason.heldCount) parts.push(t("workbench.blocked.held", { count: reason.heldCount }));
    const count = reason.overrideNeededCount;
    if (count)
      parts.push(
        t(count === 1 ? "workbench.blocked.protectedOne" : "workbench.blocked.protectedOther", {
          count,
        }),
      );
    if (reason.unchangedCount)
      parts.push(t("workbench.blocked.unchanged", { count: reason.unchangedCount }));
    return parts.length
      ? t("workbench.blocked.nothing", { reasons: parts.join(separator) })
      : t("workbench.blocked.quantity");
  });

  const batchParts = $derived.by(() => {
    const { newRows, updateRows, units, platinum } = totals;
    const orders = [];
    if (newRows) orders.push(t("workbench.totals.new", { count: newRows }));
    if (updateRows)
      orders.push(
        t(updateRows === 1 ? "workbench.totals.updateOne" : "workbench.totals.updateOther", {
          count: updateRows,
        }),
      );
    return [
      orders.join(separator),
      t(units === 1 ? "workbench.totals.itemOne" : "workbench.totals.itemOther", { count: units }),
      t("workbench.totals.platinum", { platinum: platinum.toLocaleString($locale) }),
    ];
  });
  const heldLabel = $derived(
    t(heldCount === 1 ? "workbench.execute.heldRowsOne" : "workbench.execute.heldRowsOther", {
      count: heldCount,
    }),
  );
  const unpricedLabel = $derived(
    t(
      unpricedCount === 1 ? "workbench.error.unpricedRowsOne" : "workbench.error.unpricedRowsOther",
      { count: unpricedCount },
    ),
  );
  const remaining = $derived(totals.rows - totals.batchRows);
  const remainingLabel = $derived(
    t(remaining === 1 ? "workbench.execute.remainingOne" : "workbench.execute.remainingOther", {
      count: remaining,
    }),
  );

  async function showItem(row: QueueRow | undefined): Promise<void> {
    if (!row) return;
    // A filter or the display cap can hide the first blocked item.
    if (!visibleRows.includes(row)) {
      filter = row.itemName;
      minPlat = maxPlat = null;
      listedFilter = "all";
      await tick();
    }
    document
      .querySelector(`[data-workbench-row="${CSS.escape(row.rowId)}"]`)
      ?.scrollIntoView({ block: "center" });
  }

  function untickUnpriced(): void {
    for (const row of unpricedSelectedRows(rows)) replaceRow({ ...row, selected: false });
  }

  async function signIn(): Promise<void> {
    // Browse and Alerts don't show the sign-in form.
    setMarketViewState({ typeTab: "sell" });
    try {
      const result = await invoke("popoutOpen", { kind: "section", sectionId: "market.orders" });
      if (!result.ok) lastError = t("workbench.blocked.signInFailed");
    } catch {
      lastError = t("workbench.blocked.signInFailed");
    }
  }

  async function checkSignIn(): Promise<void> {
    if (loggedIn) return;
    const session = await invoke("wfmGetSession");
    if (destroyed || loggedIn || !session.loggedIn) return;
    loggedIn = true;
    ownUserName = session.userName;
    await refreshOrdersAndReprice();
  }

  async function refreshOrdersAndReprice(): Promise<void> {
    if (!(await refreshOrdersAfterRun()) || destroyed) return;
    liveApply.cancel();
    applyLive();
  }

  async function executePlan(): Promise<void> {
    if (reason || marketBusy) return;
    lastError = null;
    rejectedValidation = null;
    const { plan } = buildPlanFromRows(rows, Date.now(), myOrders, salesFloorPercent, ordersReady);
    const prices = plan.rows.map((row) => row.platinum);
    const more = plan.rows.length - CONFIRM_ROW_PREVIEW;
    const confirmed = await confirmWithDialog(
      [
        t(
          totals.batchRows === 1
            ? "workbench.execute.confirmOne"
            : "workbench.execute.confirmOther",
          {
            count: totals.batchRows,
            details: batchParts.join(separator),
          },
        ),
        t("workbench.execute.confirmPricing", {
          min: Math.min(...prices),
          max: Math.max(...prices),
        }),
        ...(heldCount ? [heldLabel] : []),
        ...(remaining ? [remainingLabel] : []),
        ...plan.rows.slice(0, CONFIRM_ROW_PREVIEW).map((row) => {
          const previous = rows.find((queued) => queued.rowId === row.rowId)?.existingOrder;
          const line = t("workbench.execute.confirmRow", {
            item: row.itemName,
            units: row.quantity,
            price: row.platinum,
          });
          return previous
            ? t("workbench.execute.confirmUpdate", {
                line,
                units: previous.quantity,
                price: previous.platinum,
              })
            : line;
        }),
        ...(more > 0 ? [t("workbench.execute.confirmMore", { count: more })] : []),
      ].join("\n"),
      t,
    );
    if (!confirmed || reason || marketBusy || destroyed) return;
    // Fresh snapshot at confirm time: the safety engine has the final word.
    const planRowIds = new Set(plan.rows.map((row) => row.rowId));
    const snapshot = captureSafetySnapshot(
      rows.filter((row) => planRowIds.has(row.rowId)),
      safetyCtx,
      Date.now(),
    );
    const result = await tradeInvoke("workbenchExecutePlan", plan, snapshot);
    setWorkbenchState(result.state);
    if (!result.started) {
      rejectedValidation = result.validation ?? null;
      lastError = rejectedValidation?.planError
        ? t(PLAN_ERROR_KEYS[rejectedValidation.planError])
        : (result.error ?? t("workbench.error.notStarted"));
    }
  }

  function cancelRun(): void {
    void invoke("workbenchCancelRun").then(setWorkbenchState);
  }

  async function reconcile(): Promise<void> {
    reviewBusy = true;
    try {
      const result = await invoke("workbenchReconcile");
      if ("error" in result && typeof result.error === "string") lastError = result.error;
      else reviewReport = result as WorkbenchReviewReport;
    } finally {
      reviewBusy = false;
    }
  }

  async function resolveReview(
    resolutions: Array<{ intentId: string; classification: WorkbenchReviewClassification }>,
  ): Promise<void> {
    reviewBusy = true;
    try {
      const result = await invoke("workbenchResolveReview", { resolutions });
      if ("error" in result && typeof result.error === "string") lastError = result.error;
      else {
        setWorkbenchState(result as WorkbenchState);
        reviewReport = null;
      }
    } finally {
      reviewBusy = false;
    }
  }

  async function resetCorruptJournal(): Promise<void> {
    const confirmed = await confirmWithDialog(t("workbench.review.resetConfirm"), t);
    if (!confirmed) return;
    const result = await invoke("workbenchResolveReview", {
      resolutions: [],
      resetCorruptJournal: true,
    });
    if (!("error" in result && typeof result.error === "string")) {
      setWorkbenchState(result as WorkbenchState);
    }
  }

  async function resetSafetySettings(): Promise<void> {
    const confirmed = await confirmWithDialog(t("workbench.safety.resetConfirm"), t);
    if (!confirmed) return;
    resetInventorySafety();
    refreshSafety();
  }

  function changeSpare(row: QueueRow, spare: number | null): void {
    setItemSpare(rowSafetyKey(row), spare != null && spare >= 0 ? Math.floor(spare) : null);
    refreshSafety();
  }

  function changeLock(row: QueueRow): void {
    toggleSafetyLock(rowSafetyKey(row));
    refreshSafety();
  }

  function changeSetKeep(row: QueueRow): void {
    toggleSetKeep(setRootOf(row.item.internalName));
    refreshSafety();
  }

  function changeSpareDefault(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(value) && value >= 0) {
      setSpareDefault(Math.floor(value));
      refreshSafety();
    }
  }

  const run = $derived(mainState?.run ?? null);
  const doneCount = $derived(run?.rows.filter((row) => row.status === "done").length ?? 0);
  const runFinishedAt = $derived(run?.finishedAt ?? null);
  const runFinishedLabel = $derived(
    runFinishedAt != null ? new Date(runFinishedAt).toLocaleString($locale) : "",
  );

  let watchedRunPlanId: string | null = null;
  let refreshedRunPlanId: string | null = null;

  async function refreshOrdersAfterRun(): Promise<boolean> {
    if (!(await loadOwnOrders())) return false;
    rows = attachExistingOrders(rows, myOrders);
    return true;
  }

  $effect(() => {
    const progress = run;
    if (!progress) return;
    if (progress.finishedAt == null) {
      watchedRunPlanId = progress.planId;
      return;
    }
    if (running || !loggedIn) return;
    if (watchedRunPlanId !== progress.planId || refreshedRunPlanId === progress.planId) return;
    refreshedRunPlanId = progress.planId;
    void refreshOrdersAfterRun();
  });
</script>

<svelte:window onfocus={checkSignIn} />

<ModalShell ariaLabel={t("workbench.title")} {onClose}>
  <div
    class="detail-panel flex max-h-[88vh] w-[1180px] max-w-[95vw] flex-col overflow-hidden"
    data-bulk-sell-modal
  >
    <header class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <h2 class="m-0 font-display text-xl font-bold text-text-primary">
        {t("workbench.title")}
      </h2>
      <div class="flex items-center gap-3">
        <label class="flex items-center gap-2 text-xs text-text-muted">
          {t("workbench.safety.spareDefault")}
          <input
            class="{FIELD_CLASS} w-16 text-right"
            type="number"
            min="0"
            value={$inventorySafety.spareDefault}
            onchange={changeSpareDefault}
          />
        </label>
        <button type="button" class="btn-secondary btn-sm" onclick={resetSafetySettings}>
          {t("workbench.safety.reset")}
        </button>
        <button
          type="button"
          class="btn-secondary btn-sm"
          aria-pressed={showLegend}
          onclick={() => (showLegend = !showLegend)}
        >
          {t("workbench.safety.legend")}
        </button>
        <button type="button" class="detail-close" aria-label={t("common.close")} onclick={onClose}
          >&times;</button
        >
      </div>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
      {#if showLegend}
        <!-- Own scroll box: the legend is a reference list, so it must not push
             the queue it explains out of the modal body. -->
        <section
          class="shrink-0 rounded-[var(--radius-md)] border border-border bg-surface-card p-3"
          data-workbench-legend
        >
          <h3
            class="m-0 mb-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-text-secondary"
          >
            {t("workbench.safety.legend")}
          </h3>
          <ul class="m-0 grid max-h-40 gap-1 overflow-y-auto pr-1 text-xs text-text-secondary">
            {#each SAFETY_REASON_KEYS as reasonKey (reasonKey)}
              <li>{t(reasonKey, { count: 1 })}</li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if loggedIn && !ordersReady}
        <div
          class="flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-danger/40 bg-danger/10 p-2.5 text-sm text-danger"
          data-workbench-orders-error
        >
          <span>{t("workbench.ordersFetchFailed")}</span>
          <button
            type="button"
            class="btn-secondary btn-sm"
            disabled={ordersBusy}
            data-workbench-orders-retry
            onclick={() => void retryOwnOrders()}
          >
            {t("common.retry")}
          </button>
        </div>
      {/if}

      {#if safetyCtx.degradedRules.length > 0}
        <div
          class="rounded-[var(--radius-md)] border border-warning/40 bg-warning/10 p-2.5 text-sm text-warning"
          data-workbench-degraded
        >
          {t("workbench.safety.degradedRules", { rules: safetyCtx.degradedRules.join(", ") })}
        </div>
      {/if}

      {#if marketFailedNames.length > 0}
        <div
          class="rounded-[var(--radius-md)] border border-warning/40 bg-warning/10 p-2.5 text-sm text-warning"
          data-workbench-price-failed={marketFailedNames.length}
        >
          <div>
            {t(
              marketFailedNames.length === 1
                ? "workbench.marketFailedOne"
                : "workbench.marketFailedOther",
              { count: marketFailedNames.length },
            )}
          </div>
          <div class="mt-1 max-h-16 overflow-y-auto text-xs">{marketFailedNames.join(", ")}</div>
        </div>
      {/if}

      {#if mainState && (reviewRequired || reviewReport)}
        <WorkbenchReview
          wbState={mainState}
          report={reviewReport}
          busy={reviewBusy}
          {t}
          onReconcile={() => void reconcile()}
          onResolve={(resolutions) => void resolveReview(resolutions)}
          onResetCorruptJournal={() => void resetCorruptJournal()}
        />
      {/if}

      <div class="flex flex-wrap items-center gap-3">
        <input
          class="{FIELD_CLASS} w-56"
          placeholder={t("workbench.filterPlaceholder")}
          aria-label={t("workbench.filterPlaceholder")}
          data-workbench-filter
          bind:value={filter}
        />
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
        {#if noPriceHidden > 0}
          <span class="text-xs text-warning" data-workbench-no-price-hidden={noPriceHidden}>
            {t("workbench.filter.noPriceHidden", { count: noPriceHidden })}
          </span>
        {/if}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={filteredRows.length === 0}
          data-workbench-select-all
          onclick={() => selectFiltered(() => true)}
        >
          {t("common.selectMatching", { count: filteredRows.length })}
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
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={filteredRows.length === 0}
          data-workbench-select-invert
          onclick={() => selectFiltered((row) => !row.selected)}
        >
          {t("common.selectInvert", { count: filteredRows.length })}
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-3">
        {#if !marketBusy && remainingMarketCount > 0}
          <button
            type="button"
            class="btn-secondary"
            data-workbench-load-market
            onclick={() => void loadMarketForSelected()}
          >
            {t("workbench.loadMarket", { count: remainingMarketCount })}
          </button>
        {/if}
        {#if marketTotal > 0}
          <span
            class="text-xs text-text-muted"
            data-workbench-price-progress="{marketDone}/{marketTotal}"
          >
            {t(
              marketTotal === 1 ? "workbench.marketProgressOne" : "workbench.marketProgressOther",
              { done: marketDone, total: marketTotal },
            )}
          </span>
        {/if}
        {#if marketBusy}
          <button
            type="button"
            class="btn-secondary btn-sm"
            data-workbench-price-stop
            onclick={() => (marketAbort = true)}
          >
            {t("workbench.stopLoadingMarket")}
          </button>
        {/if}
        <button type="button" class="btn-secondary" onclick={refreshSafety}>
          {t("workbench.refreshSafety")}
        </button>
      </div>

      <div class="grid gap-3 md:grid-cols-2" data-workbench-strategy>
        <fieldset
          class="flex flex-wrap content-start items-end gap-3 rounded-[var(--radius-md)] border border-border p-3"
        >
          <legend class="px-1 font-display text-xs uppercase tracking-[0.06em] text-text-secondary">
            {t("workbench.section.pricing")}
          </legend>
          <label class={LABEL_CLASS}>
            {t("workbench.strategyLabel")}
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
                aria-invalid={!Number.isFinite(percentOffset)}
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
                aria-invalid={!Number.isFinite(averageCount)}
                bind:value={averageCount}
              />
            </label>
            <label class={LABEL_CLASS}>
              {t("workbench.strategy.thresholdLabel")}
              <input
                class={PRICING_FIELD_CLASS}
                type="number"
                min="0"
                aria-invalid={!Number.isFinite(averageThreshold)}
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
                aria-invalid={!Number.isFinite(marginCost)}
                bind:value={marginCost}
              />
            </label>
            <label class={LABEL_CLASS}>
              {t("workbench.strategy.marginLabel")}
              <input
                class={PRICING_FIELD_CLASS}
                type="number"
                aria-invalid={!Number.isFinite(marginPercent)}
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
                aria-invalid={!Number.isFinite(medianOffset)}
                bind:value={medianOffset}
              />
            </label>
          {/if}
        </fieldset>

        <fieldset
          class="flex flex-wrap content-start items-end gap-3 rounded-[var(--radius-md)] border border-border p-3"
        >
          <legend class="px-1 font-display text-xs uppercase tracking-[0.06em] text-text-secondary">
            {t("workbench.damping.title")}
          </legend>
          <label class={LABEL_CLASS}>
            {t("workbench.damping.minBelow")}
            <input
              class={PRICING_FIELD_CLASS}
              type="number"
              min="0"
              aria-invalid={!Number.isFinite(dampMinBelow)}
              bind:value={dampMinBelow}
            />
          </label>
          <label class={LABEL_CLASS}>
            {t("workbench.damping.maxDropPercent")}
            <input
              class={PRICING_FIELD_CLASS}
              type="number"
              min="1"
              aria-invalid={!Number.isFinite(dampMaxPercent)}
              bind:value={dampMaxPercent}
            />
          </label>
          <label class={LABEL_CLASS}>
            {t("workbench.damping.maxDropPlat")}
            <input
              class={PRICING_FIELD_CLASS}
              type="number"
              min="1"
              aria-invalid={!Number.isFinite(dampMaxPlat)}
              bind:value={dampMaxPlat}
            />
          </label>
          <label class={LABEL_CLASS} title={t("workbench.damping.outlierPercentHint")}>
            {t("workbench.damping.outlierPercent")}
            <input
              class={PRICING_FIELD_CLASS}
              type="number"
              min="0"
              max="99"
              data-workbench-outlier-percent
              aria-invalid={!Number.isFinite(outlierPercentInput)}
              bind:value={outlierPercentInput}
            />
          </label>
          <label class={LABEL_CLASS} title={t("workbench.damping.salesFloorPercentHint")}>
            {t("workbench.damping.salesFloorPercent")}
            <input
              class={PRICING_FIELD_CLASS}
              type="number"
              min="0"
              max="100"
              data-workbench-sales-floor-percent
              aria-invalid={!Number.isFinite(salesFloorPercentInput)}
              bind:value={salesFloorPercentInput}
            />
          </label>
        </fieldset>
      </div>

      {#if rows.length === 0}
        <p class="py-6 text-center text-sm text-text-muted" data-workbench-empty>
          {t("workbench.queueEmpty")}
        </p>
      {:else}
        <div class="text-xs text-text-muted">
          {queueSummary}
        </div>
        <div class="grid gap-1" data-workbench-queue>
          {#each visibleRows as row (row.rowId)}
            <WorkbenchQueueRow
              {row}
              {ordersReady}
              canSetKeep={row.item.inventoryGroup === "full_sets"}
              isLocked={$inventorySafety.locks.includes(rowSafetyKey(row))}
              isSetKept={$inventorySafety.setKeep.includes(setRootOf(row.item.internalName))}
              spareOverride={$inventorySafety.spares[rowSafetyKey(row)] ?? null}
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
        </div>
      {/if}

      {#if rejectedRows.length > 0}
        <div
          class="rounded-[var(--radius-md)] border border-border bg-surface-card p-2.5 text-xs"
          data-workbench-preview
        >
          {#each rejectedRows as row (row.rowId)}
            <div class="text-danger">
              {row.name}: {t(ROW_ERROR_KEYS[row.reason ?? "bad-quantity"])}
            </div>
          {/each}
        </div>
      {/if}

      {#if run}
        <div
          class="rounded-[var(--radius-md)] border border-border bg-surface-card p-2.5 text-xs"
          data-workbench-progress
          data-workbench-run-state={runFinishedAt != null ? "finished" : "running"}
        >
          <div class="mb-1 font-semibold">
            {#if runFinishedAt != null}
              <span class="text-text-muted">
                {t("workbench.lastRunAt", { at: runFinishedLabel })} ·
              </span>
            {/if}
            {t("workbench.runProgress", {
              done: doneCount,
              total: run.rows.length,
            })}
            {#if run.stopReason}
              · {t(STOP_REASON_KEYS[run.stopReason])}
            {/if}
          </div>
          {#each run.rows as row (row.rowId)}
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate">{row.itemName}</span>
              <span
                class={row.status === "done"
                  ? "text-success"
                  : row.status === "failed" || row.status === "blocked"
                    ? "text-danger"
                    : "text-text-muted"}
              >
                {t(ROW_STATUS_KEYS[row.status])}
              </span>
              {#if row.error}
                <span class="truncate text-danger" title={row.error}>{row.error}</span>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <footer
      class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-3 text-sm"
      data-workbench-footer
    >
      {#if totals.batchRows > 0}
        <span class="text-text-secondary" data-workbench-totals>
          {batchParts.join(" · ")}
          {#if totals.unchangedRows}
            · {t("workbench.totals.unchanged", { count: totals.unchangedRows })}
          {/if}
          {#if remaining}
            · {remainingLabel}
          {/if}
        </span>
      {/if}
      {#if heldCount > 0}
        <span class="text-warning" data-workbench-held>{heldLabel}</span>
      {/if}
      {#if uncheckedSalesCount > 0}
        <span class="text-text-muted">
          {t(
            uncheckedSalesCount === 1
              ? "workbench.execute.uncheckedSalesRowsOne"
              : "workbench.execute.uncheckedSalesRowsOther",
            { count: uncheckedSalesCount },
          )}
        </span>
      {/if}
      {#if unpricedCount && !pricingPending && reason?.kind !== "unpriced"}
        <span class="text-danger" data-workbench-unpriced>{unpricedLabel}</span>
      {/if}
      <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        {#if lastError}
          <span
            class="min-w-0 break-words rounded-[var(--radius-md)] border border-danger/40 bg-danger/10 px-2 py-1 text-danger"
            data-workbench-error
          >
            {lastError}
          </span>
        {/if}
        {#if reason}
          <div
            class="flex flex-wrap items-center gap-2"
            data-workbench-blocked-reason={reason.kind}
          >
            {#if reason.kind === "review-required"}
              {t("workbench.blocked.review")}
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="show"
                onclick={() =>
                  document
                    .querySelector("[data-workbench-review]")
                    ?.scrollIntoView({ block: "center" })}
              >
                {t("market.reprice.showLabel")}
              </button>
            {:else if reason.kind === "running"}
              {t("workbench.blocked.running", { done: doneCount, total: run?.rows.length ?? 0 })}
            {:else if reason.kind === "signed-out"}
              <span data-workbench-signin-hint>{t("workbench.blocked.signIn")}</span>
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="signin"
                onclick={signIn}>{t("market.signIn")}</button
              >
            {:else if reason.kind === "reading-orders"}
              {t("workbench.blocked.reading")}
            {:else if reason.kind === "orders-unreadable"}
              {t("workbench.blocked.unreadable")}
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="retry"
                onclick={retryOwnOrders}>{t("common.retry")}</button
              >
            {:else if reason.kind === "pricing"}
              {reason.done != null && reason.total != null
                ? t("workbench.blocked.checking", { done: reason.done, total: reason.total })
                : t("workbench.blocked.loading")}
            {:else if reason.kind === "pricing-inputs"}
              <span data-workbench-pricing-invalid>{t("workbench.blocked.pricingInputs")}</span>
            {:else if reason.kind === "unpriced"}
              <span class="text-danger" data-workbench-unpriced>{unpricedLabel}</span>
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="show"
                onclick={() => showItem(unpricedSelectedRows(rows)[0])}
                >{t("market.reprice.showLabel")}</button
              >
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="untick"
                onclick={untickUnpriced}
                >{t(
                  reason.count === 1
                    ? "workbench.blocked.untickOne"
                    : "workbench.blocked.untickOther",
                )}</button
              >
            {:else if reason.kind === "nothing-to-list"}
              {nothingToList}
              {#if reason.heldCount}
                <button
                  type="button"
                  class="btn-secondary"
                  data-workbench-blocked-action="show-held"
                  onclick={() => showItem(heldSelectedRows(rows, salesFloorPercent)[0])}
                  >{t("workbench.blocked.showHeld")}</button
                >
              {/if}
            {/if}
          </div>
        {/if}
        {#if running}
          <button type="button" class="btn-danger" data-workbench-cancel onclick={cancelRun}>
            {t(mainState?.phase === "cancelling" ? "workbench.cancelling" : "workbench.cancel")}
          </button>
        {/if}
        <button
          type="button"
          class="btn-primary px-6 py-2.5 text-base"
          disabled={reason !== null || marketBusy}
          title={!loggedIn ? t("workbench.blocked.signIn") : undefined}
          data-workbench-execute
          onclick={() => void executePlan()}
        >
          {#if remaining}
            {t("workbench.execute.first", { batch: totals.batchRows, total: totals.rows })}
          {:else if totals.batchRows}
            {t("workbench.execute.count", { count: totals.batchRows })}
          {:else}
            {t("workbench.execute")}
          {/if}
        </button>
      </div>
    </footer>
  </div>
</ModalShell>
