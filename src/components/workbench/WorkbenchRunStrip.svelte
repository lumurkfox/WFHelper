<script lang="ts">
  import type {
    WorkbenchRunProgress,
    WorkbenchStopReason,
  } from "../../../config/shared/tradeWorkbenchTypes.js";
  import { locale, type MessageKey, type Translator } from "../../lib/i18n.js";
  import { formatDateTime } from "../../lib/dateFormat.js";
  import { dateFormat } from "../../stores/preferences.js";
  import { runErrorText, type summarizeRun } from "../../lib/tradeWorkbench/runResults.js";

  interface Props {
    run: WorkbenchRunProgress;
    summary: ReturnType<typeof summarizeRun>;
    running: boolean;
    cancelling: boolean;
    startedHere: boolean;
    t: Translator;
    onCancelRun: () => void;
    onDismiss: () => void;
  }

  const { run, summary, running, cancelling, startedHere, t, onCancelRun, onDismiss }: Props =
    $props();

  const STOP_REASON_KEYS: Record<Exclude<WorkbenchStopReason, "completed">, MessageKey> = {
    cancelled: "workbench.stopReason.cancelled",
    "order-limit": "workbench.stopReason.order-limit",
    auth: "workbench.stopReason.auth",
    error: "workbench.stopReason.error",
  };

  const sent = $derived(summary.placed + summary.failed + summary.cancelled);
  const counts = $derived.by(() => {
    const { placed, failed, notSent, cancelled } = summary;
    const parts = [
      t(placed === 1 ? "workbench.run.placedOne" : "workbench.run.placedOther", { count: placed }),
    ];
    if (failed) {
      parts.push(
        t(failed === 1 ? "workbench.run.failedOne" : "workbench.run.failedOther", {
          count: failed,
        }),
      );
    }
    if (notSent) {
      parts.push(
        t(notSent === 1 ? "workbench.run.notSentOne" : "workbench.run.notSentOther", {
          count: notSent,
        }),
      );
    }
    if (!running && cancelled) {
      parts.push(
        t(cancelled === 1 ? "workbench.run.cancelledOne" : "workbench.run.cancelledOther", {
          count: cancelled,
        }),
      );
    }
    return parts.join(" · ");
  });
  const stopReason = $derived(
    summary.stopReason && summary.stopReason !== "completed"
      ? t(STOP_REASON_KEYS[summary.stopReason])
      : "",
  );
  const rowsWithDetails = $derived(
    run.rows.filter((row) => row.status === "failed" || row.status === "blocked"),
  );
</script>

{#if running}
  {@const label = t("workbench.run.sent", { sent, total: summary.total })}
  <div
    class="flex w-full items-center gap-3"
    data-workbench-run-strip
    data-workbench-run-state="running"
    data-workbench-run-placed={summary.placed}
    data-workbench-run-failed={summary.failed}
  >
    <div class="flex-1 tabular-nums">
      {label} · {counts}
      <div
        class="mt-1 h-1.5 overflow-hidden rounded-full bg-border"
        role="progressbar"
        aria-label={label}
        aria-valuenow={sent}
        aria-valuemax={summary.total}
      >
        <div class="h-full bg-accent" style:width={`${(sent / summary.total) * 100}%`}></div>
      </div>
    </div>
    <button
      type="button"
      class="btn-danger"
      data-workbench-cancel
      disabled={cancelling}
      onclick={onCancelRun}
    >
      {t(cancelling ? "workbench.cancelling" : "workbench.cancel")}
    </button>
  </div>
{:else}
  <div class="w-full min-w-0" data-workbench-run-results data-workbench-run-state="finished">
    <div class="flex items-center justify-between gap-2">
      <div role="status" class="font-semibold">
        {#if !startedHere && run.finishedAt != null}
          <span class="text-text-muted">
            {t("workbench.lastRunAt", {
              at: formatDateTime(run.finishedAt, $dateFormat, $locale),
            })} ·
          </span>
        {/if}
        {counts}
        {#if stopReason}
          · {stopReason}
        {/if}
      </div>
      <button
        type="button"
        class="btn-secondary text-xs"
        data-workbench-run-dismiss
        onclick={onDismiss}>{t("common.dismiss")}</button
      >
    </div>
    {#if summary.failed || summary.notSent || summary.cancelled}
      <div class="text-text-secondary">{t("workbench.run.retry")}</div>
      {#each rowsWithDetails.slice(0, 3) as row (row.rowId)}
        <div
          class="text-xs"
          class:text-danger={row.status === "failed"}
          class:text-text-muted={row.status === "blocked"}
          data-workbench-run-failure={row.rowId}
        >
          {runErrorText(row, t)}
        </div>
      {/each}
      {#if rowsWithDetails.length > 3}
        <div class="text-xs text-text-muted">
          {t("common.moreCount", { count: rowsWithDetails.length - 3 })}
        </div>
      {/if}
    {/if}
  </div>
{/if}
