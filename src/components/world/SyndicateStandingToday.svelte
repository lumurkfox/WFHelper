<script lang="ts">
  import ThemedButton from "../ThemedButton.svelte";
  import { locale, tr } from "../../lib/i18n.js";
  import { writtenToday } from "../../lib/syndicates/overview.js";
  import type { StandingTodayRow } from "../../lib/syndicates/standingToday.js";
  import { inventoryData, inventoryModifiedAt } from "../../stores/data.js";
  import { ensureSyndicateWiki, syndicateWiki } from "../../stores/syndicateWiki.js";

  interface Props {
    nowMs: number;
    /** Derived once by the Dailies tab, which also searches these names. */
    rows: StandingTodayRow[];
  }

  const { nowMs, rows }: Props = $props();

  // Before the first sync of the day the pools read as full, which is right for
  // the reset but blind to any cap used since without a sync.
  const stale = $derived(!writtenToday(nowMs, $inventoryModifiedAt));

  function amount(value: number): string {
    return value.toLocaleString($locale);
  }
</script>

{#if !$inventoryData}
  <p class="standing-note" data-standing-today="no-inventory">
    {$tr("dailies.standingToday.noInventory")}
  </p>
{:else if $syndicateWiki.status === "error"}
  <div class="standing-note standing-error" role="alert" data-standing-today="error">
    {$tr("syndicates.loadError")}
    <ThemedButton onClick={ensureSyndicateWiki}>{$tr("common.retry")}</ThemedButton>
  </div>
{:else if $syndicateWiki.status !== "ready"}
  <p class="standing-note" role="status" data-standing-today="loading">
    {$tr("syndicates.loading")}
  </p>
{:else if rows.length > 0}
  <div class="standing" data-standing-today>
    {#if stale}
      <p class="standing-note">{$tr("dailies.standingToday.stale")}</p>
    {/if}
    {#each rows as row (row.key)}
      <div
        class="standing-row"
        data-standing-row={row.key}
        class:standing-row--full={row.used >= row.cap}
      >
        <span class="standing-name" title={row.names.join(", ")}>
          {row.shared ? $tr("dailies.standingToday.aligned") : row.names[0]}
          {#if row.shared}
            <span class="standing-sub">{row.names.join(", ")}</span>
          {/if}
        </span>
        <div class="standing-bar">
          <div class="standing-fill" style="width: {Math.min(1, row.used / row.cap) * 100}%"></div>
        </div>
        <span class="standing-amount">
          {$tr("dailies.standingToday.amount", {
            used: amount(row.used),
            cap: amount(row.cap),
          })}
        </span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .standing {
    border-top: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0.35rem 0.75rem 0.5rem 2.05rem;
  }

  .standing-note {
    color: var(--text-muted);
    font-size: 0.7rem;
    margin: 0;
    padding: 0 0.75rem 0.4rem 2.05rem;
  }

  .standing-error {
    align-items: center;
    display: flex;
    gap: 0.75rem;
  }

  .standing .standing-note {
    padding: 0;
  }

  .standing-row {
    align-items: center;
    display: flex;
    font-size: 0.72rem;
    gap: 0.6rem;
  }

  .standing-name {
    color: var(--text-secondary);
    flex: 0 1 15rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .standing-sub {
    color: var(--text-muted);
    display: block;
    font-size: 0.66rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .standing-bar {
    background: color-mix(in srgb, var(--border) 55%, transparent);
    border-radius: 2px;
    flex: 1 1 auto;
    height: 4px;
    min-width: 3rem;
    overflow: hidden;
  }

  .standing-fill {
    background: var(--accent);
    height: 100%;
  }

  .standing-row--full .standing-fill {
    background: var(--success);
  }

  .standing-amount {
    color: var(--text-primary);
    flex: 0 0 auto;
    font-variant-numeric: tabular-nums;
    min-width: 7.5rem;
    text-align: right;
  }
</style>
