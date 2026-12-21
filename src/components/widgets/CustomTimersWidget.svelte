<script lang="ts">
  import { onMount } from "svelte";

  import type { CustomTimer, CustomTimerStoreState } from "../../../config/shared/customTimers.js";
  import type { NotificationChannelState } from "../../../config/shared/notifications.js";
  import { timeTo } from "../../lib/format.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { dateFormat } from "../../stores/preferences.js";
  import { invoke, on } from "../../lib/ipc.js";
  import {
    nextRingLabel,
    onWindowRegainsFocus,
    timerStoreWarningKey,
    timersMuted,
    upcomingTimers,
  } from "../../lib/world/customTimers.js";
  import { dashboardLayout, settingNumber, widgetSettings } from "../../stores/dashboard.js";
  import WidgetFrame from "./WidgetFrame.svelte";

  interface Props {
    nowMs: number;
  }

  const { nowMs }: Props = $props();

  /** Under an hour reads as warning, under ten minutes as danger, as on the World tab. */
  const URGENT_MS = 60 * 60_000;
  const CRITICAL_MS = 10 * 60_000;

  let timers = $state<CustomTimer[]>([]);
  let store = $state<CustomTimerStoreState>("ok");
  let channels = $state<NotificationChannelState | null>(null);
  let loaded = $state(false);
  let failed = $state(false);

  /** Routing changes in Settings, so it is read again on return; a failed read
   *  keeps what was last known. */
  async function refreshChannels(): Promise<void> {
    try {
      channels = await invoke("getNotificationChannels");
    } catch {
      /* keep the previous routing */
    }
  }

  async function read(): Promise<void> {
    try {
      const snapshot = await invoke("getCustomTimers");
      timers = snapshot.timers;
      store = snapshot.store;
      failed = false;
    } catch {
      failed = true;
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void refreshChannels();
    const stopFocus = onWindowRegainsFocus(() => void refreshChannels());
    void read();
    const stopUpdates = on("custom-timers-updated", (next) => {
      timers = next;
      loaded = true;
      // A broadcast means a read works; the file's state is read again, as the
      // failed read never reported it.
      if (failed) {
        failed = false;
        void read();
      }
    });
    return () => {
      stopFocus();
      stopUpdates();
    };
  });

  const settings = $derived(widgetSettings($dashboardLayout, "widget.customTimers"));
  const limit = $derived(settingNumber(settings, "limit", 5));
  const upcoming = $derived(upcomingTimers(timers, nowMs));
  const shown = $derived(upcoming.slice(0, limit));
  const off = $derived(timers.length - upcoming.length);
  const muted = $derived(timersMuted(channels));
  // A timer file that was not read cleanly may be missing timers, so the plain
  // empty text would be a false "nothing here".
  const storeWarning = $derived(timerStoreWarningKey(store));
</script>

<WidgetFrame
  widgetId="widget.customTimers"
  loading={!loaded}
  errorKey={failed ? "customTimers.loadFailed" : null}
  empty={upcoming.length === 0 && !storeWarning}
  emptyKey={timers.length === 0 ? "customTimers.empty" : "dashboard.timers.allOff"}
  overflow={upcoming.length - shown.length}
>
  {#snippet subtitle()}
    {#if !failed && upcoming.length > 0 && muted}
      <p class="m-0 text-xs text-warning" data-widget-muted>{$tr("customTimers.muted")}</p>
    {/if}
    {#if !failed && storeWarning}
      <p class="m-0 text-xs text-warning" data-widget-store={store}>{$tr(storeWarning)}</p>
    {/if}
    {#if off > 0 && !failed}
      <p class="m-0 text-[0.68rem] uppercase tracking-[0.06em] text-text-muted" data-widget-status>
        {$tr("dashboard.timers.offCount", { count: String(off) })}
      </p>
    {/if}
  {/snippet}
  <ul class="m-0 max-h-[340px] flex-1 list-none overflow-y-auto p-0">
    {#each shown as row (row.timer.id)}
      <li
        class="flex items-baseline gap-2 py-1 text-sm"
        data-widget-timer={row.timer.id}
        title={$tr("customTimers.nextRing", {
          when: nextRingLabel(row.next, $locale, $dateFormat),
        })}
      >
        <span class="min-w-0 flex-1 truncate text-text-secondary">{row.timer.name}</span>
        <span
          class="shrink-0 tabular-nums text-xs"
          class:text-text-primary={row.left >= URGENT_MS}
          class:text-warning={row.left < URGENT_MS && row.left >= CRITICAL_MS}
          class:text-danger={row.left < CRITICAL_MS}
          data-widget-timer-countdown>{timeTo(new Date(row.next), nowMs)}</span
        >
      </li>
    {/each}
  </ul>
</WidgetFrame>
