<script lang="ts">
  import { onMount } from "svelte";
  import type { Translator } from "../../lib/i18n.js";
  import type { ListingReview } from "../../lib/tradeWorkbench/queueModel.js";

  interface Props {
    review: ListingReview;
    t: Translator;
    summary: string;
    sending: boolean;
    onBack: () => void;
    onConfirm: () => void;
  }

  const { review, t, summary, sending, onBack, onConfirm }: Props = $props();
  const skipKeys = {
    "no-price": "analysis.noPrice",
    held: "workbench.confirm.held",
    protected: "workbench.confirm.protected",
    unchanged: "workbench.confirm.unchanged",
  } as const;

  let back: HTMLButtonElement;
  onMount(() => back.focus());
</script>

<div class="flex w-full min-w-0 flex-col gap-2">
  <div class="font-semibold text-text-primary" data-workbench-confirm-summary>{summary}</div>
  <div
    class="max-h-[min(14rem,32vh)] overflow-auto rounded-[var(--radius-md)] border border-border"
    data-workbench-confirm-list
  >
    <table class="w-full text-left text-text-secondary">
      <thead class="sticky top-0 bg-surface-card text-xs text-text-muted">
        <tr>
          <th class="px-3 py-1">{t("common.item")}</th>
          <th class="px-3 py-1 text-right">{t("browse.col.qty")}</th>
          <th class="px-3 py-1 text-right">{t("common.price")}</th>
        </tr>
      </thead>
      <tbody>
        {#each review.lines as line (line.rowId)}
          <tr
            class="border-t border-border"
            data-workbench-confirm-line={line.rowId}
            data-workbench-confirm-mode={line.mode}
          >
            <td class="px-3 py-1">{line.itemName}</td>
            <td class="px-3 py-1 text-right whitespace-nowrap tabular-nums">
              {#if line.previousQuantity != null && line.previousQuantity !== line.quantity}
                <span class="text-text-muted">{line.previousQuantity} →</span>
              {/if}
              {line.quantity}
            </td>
            <td class="px-3 py-1 text-right whitespace-nowrap tabular-nums">
              {#if line.previousPlatinum != null && line.previousPlatinum !== line.platinum}
                <span class="text-text-muted">{line.previousPlatinum}p →</span>
              {/if}
              {line.platinum}p
              {#if line.mode === "create"}
                <span class="ml-1 rounded-[var(--radius-md)] border border-border px-1 text-xs"
                  >{t("workbench.confirm.new")}</span
                >
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if review.skipped.length}
    <div class="text-xs text-text-secondary" data-workbench-confirm-skipped>
      <div class="font-semibold">{t("workbench.confirm.notListed")}</div>
      <ul class="m-0 max-h-[min(6rem,13vh)] overflow-auto">
        {#each review.skipped as item (item.rowId)}
          <li data-workbench-confirm-skip={item.reason}>
            {item.itemName} <span class="text-text-muted">· {t(skipKeys[item.reason])}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if review.remaining}
    <span class="text-text-secondary">
      {t(
        review.remaining === 1
          ? "workbench.execute.remainingOne"
          : "workbench.execute.remainingOther",
        { count: review.remaining },
      )}
    </span>
  {/if}
  <div class="flex justify-end gap-2">
    <button
      type="button"
      bind:this={back}
      class="btn-secondary"
      data-workbench-confirm-back
      disabled={sending}
      onclick={onBack}>{t("common.back")}</button
    >
    <button
      type="button"
      class="btn-primary"
      data-workbench-confirm-send
      disabled={sending}
      onclick={onConfirm}
    >
      {t(review.lines.length === 1 ? "workbench.confirm.sendOne" : "workbench.confirm.sendOther", {
        count: review.lines.length,
      })}
    </button>
  </div>
</div>
