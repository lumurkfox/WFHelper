<script lang="ts">
  import WorkbenchConfirm from "./WorkbenchConfirm.svelte";
  import WorkbenchRunStrip from "./WorkbenchRunStrip.svelte";
  import type {
    WorkbenchPlanValidation,
    WorkbenchRunProgress,
  } from "../../../config/shared/tradeWorkbenchTypes.js";
  import type { summarizeRun } from "../../lib/tradeWorkbench/runResults.js";
  import type { MessageKey, Translator } from "../../lib/i18n.js";
  import type {
    ListingReview,
    planTotals,
    resolveListBlockedReason,
  } from "../../lib/tradeWorkbench/queueModel.js";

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

  interface Props {
    review: ListingReview | null;
    reviewClosedNotice: string | null;
    sending: boolean;
    onBack: () => void;
    onConfirm: () => void;
    totals: ReturnType<typeof planTotals>;
    batchParts: string[];
    remaining: number;
    remainingLabel: string;
    heldCount: number;
    heldLabel: string;
    uncheckedSalesCount: number;
    unpricedCount: number;
    costNeeded: boolean;
    pricingPending: boolean;
    lastError: string | null;
    reason: ReturnType<typeof resolveListBlockedReason>;
    nothingToList: string;
    rejectedRows: (WorkbenchPlanValidation["rows"][number] & { name: string })[];
    run: WorkbenchRunProgress | null;
    runSummary: ReturnType<typeof summarizeRun> | null;
    startedHere: boolean;
    dismissed: boolean;
    onDismiss: () => void;
    running: boolean;
    cancelling: boolean;
    loggedIn: boolean;
    marketBusy: boolean;
    t: Translator;
    onShowReview: () => void;
    onSignIn: () => void;
    onRetryOrders: () => void;
    onShowUnpriced: () => void;
    onUntickUnpriced: () => void;
    onShowHeld: () => void;
    onCancelRun: () => void;
    onExecute: () => void;
  }

  const {
    review,
    reviewClosedNotice,
    sending,
    onBack,
    onConfirm,
    totals,
    batchParts,
    remaining,
    remainingLabel,
    heldCount,
    heldLabel,
    uncheckedSalesCount,
    unpricedCount,
    costNeeded,
    pricingPending,
    lastError,
    reason,
    nothingToList,
    rejectedRows,
    run,
    runSummary,
    startedHere,
    dismissed,
    onDismiss,
    running,
    cancelling,
    loggedIn,
    marketBusy,
    t,
    onShowReview,
    onSignIn,
    onRetryOrders,
    onShowUnpriced,
    onUntickUnpriced,
    onShowHeld,
    onCancelRun,
    onExecute,
  }: Props = $props();
</script>

{#snippet unpricedActions()}
  <button
    type="button"
    class="btn-secondary"
    data-workbench-blocked-action="show"
    onclick={onShowUnpriced}>{t("market.reprice.showLabel")}</button
  >
  <button
    type="button"
    class="btn-secondary"
    data-workbench-blocked-action="untick"
    onclick={onUntickUnpriced}
    >{t(
      unpricedCount === 1 ? "workbench.blocked.untickOne" : "workbench.blocked.untickOther",
    )}</button
  >
{/snippet}

<footer
  class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-3 text-sm"
  data-workbench-footer
>
  {#if run && runSummary && (running || (runSummary.finished && !dismissed && !review))}
    <WorkbenchRunStrip
      {run}
      summary={runSummary}
      {running}
      {cancelling}
      {startedHere}
      {t}
      {onCancelRun}
      {onDismiss}
    />
  {/if}
  {#if !running && review}
    <WorkbenchConfirm
      {review}
      {t}
      summary={batchParts.join(" · ")}
      {sending}
      {onBack}
      {onConfirm}
    />
  {:else if !running}
    {#if rejectedRows.length > 0}
      <div
        class="max-h-[16vh] w-full overflow-auto rounded-[var(--radius-md)] border border-border bg-surface-card p-2.5 text-xs"
        data-workbench-preview
      >
        {#each rejectedRows as row (row.rowId)}
          <div class="text-danger">
            {row.name}: {t(ROW_ERROR_KEYS[row.reason ?? "bad-quantity"])}
          </div>
        {/each}
      </div>
    {/if}

    {#if reviewClosedNotice}
      <span role="status" class="text-warning" data-workbench-review-closed
        >{reviewClosedNotice}</span
      >
    {/if}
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
    <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
      {#if unpricedCount > 0 && !pricingPending && reason?.kind !== "unpriced"}
        <span class="text-text-secondary" data-workbench-unpriced>
          {t(
            unpricedCount === 1 ? "workbench.execute.skippedOne" : "workbench.execute.skippedOther",
            { count: unpricedCount },
          )}
        </span>
        {@render unpricedActions()}
      {/if}
      {#if lastError}
        <span
          class="min-w-0 break-words rounded-[var(--radius-md)] border border-danger/40 bg-danger/10 px-2 py-1 text-danger"
          data-workbench-error
        >
          {lastError}
        </span>
      {/if}
      {#if reason}
        <div class="flex flex-wrap items-center gap-2" data-workbench-blocked-reason={reason.kind}>
          {#if reason.kind === "review-required"}
            {t("workbench.blocked.review")}
            <button
              type="button"
              class="btn-secondary"
              data-workbench-blocked-action="show"
              onclick={onShowReview}
            >
              {t("market.reprice.showLabel")}
            </button>
          {:else if reason.kind === "signed-out"}
            <span data-workbench-signin-hint>{t("workbench.blocked.signIn")}</span>
            <button
              type="button"
              class="btn-secondary"
              data-workbench-blocked-action="signin"
              onclick={onSignIn}>{t("market.signIn")}</button
            >
          {:else if reason.kind === "reading-orders"}
            {t("workbench.blocked.reading")}
          {:else if reason.kind === "orders-unreadable"}
            {t("workbench.blocked.unreadable")}
            <button
              type="button"
              class="btn-secondary"
              data-workbench-blocked-action="retry"
              onclick={onRetryOrders}>{t("common.retry")}</button
            >
          {:else if reason.kind === "pricing"}
            {reason.done != null && reason.total != null
              ? t("workbench.blocked.checking", { done: reason.done, total: reason.total })
              : t("workbench.blocked.loading")}
          {:else if reason.kind === "pricing-inputs"}
            <span data-workbench-pricing-invalid>
              {t(costNeeded ? "workbench.strategy.costNeeded" : "workbench.blocked.pricingInputs")}
            </span>
          {:else if reason.kind === "unpriced"}
            <span class="text-danger" data-workbench-unpriced>
              {#if costNeeded}
                {t("workbench.strategy.costNeeded")}
              {:else}
                {t(
                  unpricedCount === 1
                    ? "workbench.error.unpricedRowsOne"
                    : "workbench.error.unpricedRowsOther",
                  { count: unpricedCount },
                )}
              {/if}
            </span>
            {@render unpricedActions()}
          {:else if reason.kind === "nothing-to-list"}
            {nothingToList}
            {#if reason.heldCount}
              <button
                type="button"
                class="btn-secondary"
                data-workbench-blocked-action="show-held"
                onclick={onShowHeld}>{t("workbench.blocked.showHeld")}</button
              >
            {/if}
          {/if}
        </div>
      {/if}
      <button
        type="button"
        class="btn-primary px-6 py-2.5 text-base"
        disabled={reason !== null || marketBusy}
        title={!loggedIn ? t("workbench.blocked.signIn") : undefined}
        data-workbench-execute
        onclick={onExecute}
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
  {/if}
</footer>
