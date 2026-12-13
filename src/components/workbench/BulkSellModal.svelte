<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { get } from "svelte/store";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";

  import WorkbenchFooter from "./WorkbenchFooter.svelte";
  import { FIELD_CLASS } from "./fieldStyles.js";
  import WorkbenchPricingBar from "./WorkbenchPricingBar.svelte";
  import WorkbenchQueueFilters from "./WorkbenchQueueFilters.svelte";
  import WorkbenchQueueTable from "./WorkbenchQueueTable.svelte";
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
  import { marketSession, setMarketViewState } from "../../stores/market.js";
  import { relicDb } from "../../stores/relics.js";
  import {
    isValidPricingField,
    setWorkbenchPricing,
    workbenchPricing,
  } from "../../stores/workbenchPricing.js";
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
    buildListingReview,
    buildSelectedQueueRows,
    clearSalesFloorAcknowledgement,
    DEFAULT_SALES_FLOOR_PERCENT,
    filterQueueRows,
    heldSelectedRows,
    type ListingReview,
    listingReviewSendArgs,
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
    activeRunRows,
    attentionSnapshot,
    rowNeedsAttention,
  } from "../../lib/tradeWorkbench/queueTable.js";
  import {
    markQueueMarketFetched,
    readCachedMarginCost,
    readCachedQueueRows,
    writeCachedMarginCost,
    writeCachedQueueRows,
  } from "../../lib/tradeWorkbench/queueCache.js";
  import {
    stateAfterStart,
    summarizeRun,
    untickPlacedRows,
  } from "../../lib/tradeWorkbench/runResults.js";
  import { setWorkbenchState, workbenchState } from "../../lib/tradeWorkbench/workbenchState.js";
  import {
    type WorkbenchPlanValidation,
    type WorkbenchReviewClassification,
    type WorkbenchReviewReport,
    type WorkbenchState,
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

  const safetyCtx = $derived($inventorySafetyContext);

  let rows = $state<QueueRow[]>([]);
  let filter = $state("");
  let minPlat = $state<number | null>(null);
  let maxPlat = $state<number | null>(null);
  let attentionOnly = $state(false);
  let attentionIds = $state<ReadonlySet<string>>(new Set());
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
  const restoredPricing = get(workbenchPricing);
  let queueBuilt = $state(false);

  let strategyId = $state(restoredPricing.strategyId);
  let percentOffset = $state(restoredPricing.percentOffset);
  let averageCount = $state(restoredPricing.averageCount);
  let averageThreshold = $state(restoredPricing.averageThreshold);
  let marginCost = $state(readCachedMarginCost());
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
  let outlierPercentInput = $state<number | null | undefined>(restoredPricing.outlierPercent);
  let salesFloorPercentInput = $state<number | null | undefined>(restoredPricing.salesFloorPercent);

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
  const costNeeded = $derived(
    strategyId === "target-margin" && (!Number.isFinite(marginCost) || marginCost <= 0),
  );
  // Books can arrive while a pricing input is invalid.
  const pricingInputsValid = $derived.by(() => {
    if (
      !isValidPricingField("dampMinBelow", dampMinBelow) ||
      !isValidPricingField("dampMaxPercent", dampMaxPercent) ||
      !isValidPricingField("dampMaxPlat", dampMaxPlat) ||
      !isValidPricingField("outlierPercent", outlierPercentInput) ||
      !isValidPricingField("salesFloorPercent", salesFloorPercentInput)
    ) {
      return false;
    }

    const config = liveConfig;
    switch (config.id) {
      case "percent-offset":
        return isValidPricingField("percentOffset", config.percent);
      case "bounded-cheapest-average":
        return (
          isValidPricingField("averageCount", config.count) &&
          isValidPricingField("averageThreshold", config.thresholdPercent)
        );
      case "target-margin":
        return (
          Number.isFinite(config.costPlat) &&
          isValidPricingField("marginPercent", config.marginPercent)
        );
      case "median-48h":
      case "median-90d":
        return isValidPricingField("medianOffset", config.offsetPlat);
      default:
        return true;
    }
  });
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
  const attentionRows = $derived.by(() => {
    const context = { salesFloorPercent, ordersReady, checkingPriceIds };
    return rows.filter((row) => rowNeedsAttention(row, context));
  });
  function refreshAttentionSnapshot(): void {
    attentionIds = attentionSnapshot(rows, { salesFloorPercent, ordersReady, checkingPriceIds });
  }

  function setAttentionOnly(enabled: boolean): void {
    if (enabled && !attentionOnly) refreshAttentionSnapshot();
    attentionOnly = enabled;
  }

  const pricingSettled = $derived(queueBuilt && !pricingPending);
  $effect.pre(() => {
    if (pricingSettled) {
      untrack(() => {
        if (attentionOnly) refreshAttentionSnapshot();
      });
    }
  });

  const filterSource = $derived(
    attentionOnly ? rows.filter((row) => attentionIds.has(row.rowId)) : rows,
  );
  const filteredRows = $derived(filterQueueRows(filterSource, queueFilter));
  let queueTable: ReturnType<typeof WorkbenchQueueTable>;
  const noPriceHidden = $derived(unpricedHiddenCount(filterSource, queueFilter));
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
        name: rows.find((queued) => queued.rowId === row.rowId)?.itemName ?? t("common.item"),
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
    writeCachedMarginCost(marginCost);
    setWorkbenchPricing({
      strategyId,
      percentOffset,
      averageCount,
      averageThreshold,
      marginPercent,
      medianOffset,
      dampMinBelow,
      dampMaxPercent,
      dampMaxPlat,
      outlierPercent: outlierPercentInput,
      salesFloorPercent: salesFloorPercentInput,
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
  function queueSummary(shown: number): string {
    const total = rows.length;
    const summary = t(total === 1 ? "workbench.queueSummaryOne" : "workbench.queueSummaryOther", {
      total,
      selected: selectedCount,
    });
    return shown < total
      ? summary + separator + t("workbench.queueSummaryShown", { shown })
      : summary;
  }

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
    const { newRows, updateRows, units, platinum } = listingReview?.totals ?? totals;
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
  const remaining = $derived(totals.rows - totals.batchRows);
  const remainingLabel = $derived(
    t(remaining === 1 ? "workbench.execute.remainingOne" : "workbench.execute.remainingOther", {
      count: remaining,
    }),
  );

  async function showItem(row: QueueRow | undefined): Promise<void> {
    if (!row) return;
    if (!queueTable.isVisible(row.rowId)) {
      if (!filteredRows.some((match) => match.rowId === row.rowId)) {
        filter = row.itemName;
        minPlat = maxPlat = null;
        listedFilter = "all";
        attentionOnly = false;
        await tick();
      }
      queueTable.reveal(row.rowId);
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

  let listingReview = $state.raw<ListingReview | null>(null);
  let sending = $state(false);
  let reviewClosedNotice = $state<string | null>(null);
  const runKey = $derived(
    JSON.stringify([mainState?.phase, mainState?.run?.planId, reviewRequired]),
  );

  function reviewInputs() {
    return { myOrders, loggedIn, ordersReady, ordersBusy, runKey, session: $marketSession };
  }

  let reviewed: ReturnType<typeof reviewInputs>;

  function openReview(): void {
    if (reason || marketBusy || sending || listingReview) return;
    lastError = null;
    rejectedValidation = null;
    reviewClosedNotice = null;
    reviewed = reviewInputs();
    listingReview = buildListingReview(rows, Date.now(), myOrders, salesFloorPercent, ordersReady);
  }

  function closeReview(): void {
    if (!sending) listingReview = null;
  }

  $effect(() => {
    if (!listingReview || sending) return;
    if (
      (reviewed.loggedIn && !loggedIn) ||
      (reviewed.session !== $marketSession && !$marketSession.loggedIn)
    ) {
      loggedIn = false;
      ownUserName = null;
      reviewClosedNotice = t("workbench.confirm.signedOut");
    } else if (reviewed.runKey !== runKey) {
      reviewClosedNotice = t("workbench.confirm.runChanged");
    } else if (
      reviewed.myOrders !== myOrders ||
      reviewed.ordersReady !== ordersReady ||
      reviewed.ordersBusy !== ordersBusy
    ) {
      reviewClosedNotice = t("workbench.confirm.ordersChanged");
    } else {
      return;
    }
    closeReview();
  });

  async function confirmListing(): Promise<void> {
    if (!listingReview || sending || destroyed) return;
    sending = true;
    try {
      const { plan, snapshot } = listingReviewSendArgs(listingReview, rows, safetyCtx, Date.now());
      const result = await tradeInvoke("workbenchExecutePlan", plan, snapshot);
      if (destroyed) return;
      if (result.started && result.state.run) {
        startedRunPlanId = result.state.run.planId;
        watchedRunPlanId = startedRunPlanId;
      }
      setWorkbenchState(stateAfterStart(mainState, result));
      listingReview = null;
      if (!result.started) {
        rejectedValidation = result.validation ?? null;
        lastError = rejectedValidation?.planError
          ? t(PLAN_ERROR_KEYS[rejectedValidation.planError])
          : (result.error ?? t("workbench.error.notStarted"));
      }
    } finally {
      sending = false;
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
    if (listingReview !== null) return;
    const confirmed = await confirmWithDialog(t("workbench.safety.resetConfirm"), t);
    if (!confirmed || listingReview !== null) return;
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
    if (listingReview !== null) return;
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(value) && value >= 0) {
      setSpareDefault(Math.floor(value));
      refreshSafety();
    }
  }

  const run = $derived(mainState?.run ?? null);
  const runSummary = $derived(run ? summarizeRun(run) : null);
  let startedRunPlanId = $state<string | null>(null);
  let dismissedRunPlanId = $state<string | null>(null);
  const runDismissed = $derived(run?.planId === dismissedRunPlanId);
  let untickedRunPlanId: string | null = null;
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
    if (running || watchedRunPlanId !== progress.planId) return;
    if (untickedRunPlanId !== progress.planId) {
      untickedRunPlanId = progress.planId;
      rows = untrack(() => untickPlacedRows(rows, progress.rows));
    }
    if (!loggedIn || refreshedRunPlanId === progress.planId) return;
    refreshedRunPlanId = progress.planId;
    void refreshOrdersAfterRun();
  });
</script>

<svelte:window onfocus={checkSignIn} />

<ModalShell
  ariaLabel={t("workbench.title")}
  onClose={() => (listingReview ? closeReview() : onClose())}
>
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
            disabled={listingReview !== null}
            data-workbench-spare-default
            onchange={changeSpareDefault}
          />
        </label>
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={listingReview !== null}
          data-workbench-safety-reset
          onclick={resetSafetySettings}
        >
          {t("workbench.safety.reset")}
        </button>
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={listingReview !== null}
          onclick={refreshSafety}
        >
          {t("workbench.refreshSafety")}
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

    <div
      class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3"
      class:opacity-45={listingReview !== null}
      data-workbench-body
      inert={listingReview !== null}
    >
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

      <WorkbenchPricingBar
        {marketDone}
        {marketTotal}
        {marketBusy}
        {remainingMarketCount}
        onLoadMarket={() => void loadMarketForSelected()}
        onStopMarket={() => (marketAbort = true)}
        bind:strategyId
        bind:percentOffset
        bind:averageCount
        bind:averageThreshold
        bind:marginCost
        {costNeeded}
        bind:marginPercent
        bind:medianOffset
        bind:dampMinBelow
        bind:dampMaxPercent
        bind:dampMaxPlat
        bind:outlierPercentInput
        bind:salesFloorPercentInput
      />

      <WorkbenchQueueFilters
        bind:filter
        bind:minPlat
        bind:maxPlat
        bind:listedFilter
        bind:attentionOnly={() => attentionOnly, setAttentionOnly}
        attentionCount={attentionRows.length}
        {t}
        {noPriceHidden}
        matchingCount={filteredRows.length}
        {selectedCount}
        {selectFiltered}
        {clearSelection}
      />

      <WorkbenchQueueTable
        totalCount={rows.length}
        {queueSummary}
        bind:this={queueTable}
        {rows}
        {filteredRows}
        {selectFiltered}
        {pricingSettled}
        pricesStale={!pricingInputsValid}
        runRows={activeRunRows(run, !runDismissed)}
        {ordersReady}
        inventorySafety={$inventorySafety}
        {t}
        {toggleSelect}
        {changeQuantity}
        {changeManualPrice}
        {acknowledgeOverride}
        {salesFloorPercent}
        {checkingPriceIds}
        {salesLoading}
        {confirmSalesFloor}
        {changeLock}
        {changeSetKeep}
        {changeSpare}
      />
    </div>

    <WorkbenchFooter
      {totals}
      {batchParts}
      {remaining}
      {remainingLabel}
      {heldCount}
      {heldLabel}
      {uncheckedSalesCount}
      {unpricedCount}
      {costNeeded}
      {pricingPending}
      {lastError}
      {reason}
      {nothingToList}
      {rejectedRows}
      {run}
      {runSummary}
      startedHere={run?.planId === startedRunPlanId}
      dismissed={runDismissed}
      onDismiss={() => (dismissedRunPlanId = run?.planId ?? null)}
      {running}
      cancelling={mainState?.phase === "cancelling"}
      {loggedIn}
      {marketBusy}
      {t}
      onShowReview={() =>
        document.querySelector("[data-workbench-review]")?.scrollIntoView({ block: "center" })}
      onSignIn={signIn}
      onRetryOrders={retryOwnOrders}
      onShowUnpriced={() => showItem(unpricedSelectedRows(rows)[0])}
      onUntickUnpriced={untickUnpriced}
      onShowHeld={() => showItem(heldSelectedRows(rows, salesFloorPercent)[0])}
      onCancelRun={cancelRun}
      review={listingReview}
      {reviewClosedNotice}
      {sending}
      onBack={closeReview}
      onConfirm={() => void confirmListing()}
      onExecute={openReview}
    />
  </div>
</ModalShell>
