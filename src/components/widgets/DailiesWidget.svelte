<script lang="ts">
  import { onMount } from "svelte";

  import { nextDailyResetUtc, nextWeeklyResetUtc, parseIsoDate, timeTo } from "../../lib/format.js";
  import { tr, type MessageKey } from "../../lib/i18n.js";
  import { loadTracker, trackerSummary } from "../../lib/world/dailies.js";
  import { autoTrackerState } from "../../lib/world/dailiesAuto.js";
  import { trackerExpiries, trackerLive } from "../../lib/world/dailiesLive.js";
  import { dashboardLayout, settingNumber, widgetSettings } from "../../stores/dashboard.js";
  import { inventoryData, inventoryModifiedAt } from "../../stores/data.js";
  import { worldData } from "../../stores/world.js";
  import WidgetFrame from "./WidgetFrame.svelte";

  interface Props {
    nowMs: number;
    nowCoarseMs: number;
  }

  const { nowMs, nowCoarseMs }: Props = $props();

  // The Dailies tab can be popped out beside the dashboard and saves to the same
  // storage, so edits made there arrive as a storage event in this window.
  let tracker = $state(loadTracker());

  onMount(() => {
    const refresh = () => (tracker = loadTracker());
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  });

  const settings = $derived(widgetSettings($dashboardLayout, "widget.dailies"));
  const limit = $derived(settingNumber(settings, "limit", 5));
  const wd = $derived($worldData);
  // Doneness moves on the minute scale at most, so it follows the coarse clock.
  const summary = $derived(
    trackerSummary(
      tracker,
      autoTrackerState($inventoryData, wd, nowCoarseMs, $inventoryModifiedAt),
      new Date(nowCoarseMs),
      trackerExpiries(wd),
      (id) => trackerLive(id, wd, $tr, nowCoarseMs).expiry,
    ),
  );
  const shown = $derived(summary.pending.slice(0, limit));
  // Nothing tracked is not the same as everything done.
  const untracked = $derived(summary.total.daily + summary.total.weekly === 0);

  const GROUPS: Array<{ key: "daily" | "weekly"; labelKey: MessageKey }> = [
    { key: "daily", labelKey: "dailies.groupDaily" },
    { key: "weekly", labelKey: "dailies.groupWeekly" },
  ];

  function resetIn(group: "daily" | "weekly"): string {
    const now = new Date(nowMs);
    return timeTo(group === "daily" ? nextDailyResetUtc(now) : nextWeeklyResetUtc(now), nowMs);
  }

  function expiresIn(expiry: string): string {
    const date = parseIsoDate(expiry);
    return date ? timeTo(date, nowMs) : "";
  }
</script>

<WidgetFrame
  widgetId="widget.dailies"
  empty={untracked}
  emptyKey="dashboard.dailies.noneTracked"
  overflow={summary.pending.length - shown.length}
>
  <div class="flex flex-col gap-1.5">
    {#each GROUPS as group (group.key)}
      {@const done = summary.done[group.key]}
      {@const total = summary.total[group.key]}
      <div class="flex items-center gap-2 text-xs" data-dailies-group={group.key}>
        <span class="w-14 shrink-0 font-semibold text-text-primary">{$tr(group.labelKey)}</span>
        <span
          class="shrink-0 tabular-nums text-text-secondary"
          title={$tr("dailies.groupProgress", { done: String(done), total: String(total) })}
          >{done}/{total}</span
        >
        <div class="h-[3px] min-w-8 flex-1 overflow-hidden rounded-sm bg-border/60">
          <div
            class="h-full bg-accent"
            style="width: {total > 0 ? (done / total) * 100 : 0}%"
          ></div>
        </div>
        <span class="shrink-0 tabular-nums text-text-muted" data-dailies-reset={group.key}>
          {$tr("dailies.resetsIn", { time: resetIn(group.key) })}
        </span>
      </div>
    {/each}
  </div>
  {#if shown.length === 0}
    <p class="m-0 flex flex-1 items-center justify-center py-2 text-center text-xs text-text-muted">
      {$tr("dashboard.dailies.allDone")}
    </p>
  {:else}
    <ul class="m-0 max-h-[340px] flex-1 list-none overflow-y-auto p-0">
      {#each shown as task (task.id)}
        <li class="flex items-baseline gap-2 py-1 text-sm" data-dailies-pending={task.id}>
          <span class="min-w-0 flex-1 truncate text-text-secondary"
            >{task.label ?? (task.labelKey ? $tr(task.labelKey) : task.id)}</span
          >
          {#if task.target > 1}
            <span class="shrink-0 tabular-nums text-xs text-text-muted"
              >{task.count}/{task.target}</span
            >
          {/if}
          {#if task.expiry}
            <span
              class="shrink-0 tabular-nums text-xs text-text-muted"
              title={$tr("dailies.resetsIn", { time: expiresIn(task.expiry) })}
              data-dailies-pending-expiry={task.id}>{expiresIn(task.expiry)}</span
            >
          {/if}
          <span class="shrink-0 text-[0.68rem] uppercase tracking-[0.06em] text-text-muted">
            {$tr(task.group === "daily" ? "dailies.groupDaily" : "dailies.groupWeekly")}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</WidgetFrame>
