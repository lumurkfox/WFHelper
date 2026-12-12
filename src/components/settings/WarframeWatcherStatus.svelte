<script lang="ts">
  import { onMount } from "svelte";

  import { invoke } from "../../lib/ipc.js";
  import { tr } from "../../lib/i18n.js";
  import { createWatcherStatus } from "../../lib/warframeWatcherStatus.js";

  const watcher = createWatcherStatus({
    getStatus: () => invoke("getWarframeWatcherStatus"),
    restart: () => invoke("restartWarframeWatcher"),
  });
  const view = watcher.view;

  // Mounted when the setting is on: a watcher that was just started has no heartbeat yet.
  onMount(() => {
    void watcher.settle();
    return watcher.watch();
  });

  $: label = $view.failed
    ? $tr("settings.warframeWatcherRestartFailed")
    : $view.busy && $view.running !== true
      ? $tr("settings.warframeWatcherChecking")
      : $view.running === null
        ? ""
        : $view.running
          ? $tr("settings.warframeWatcherRunning")
          : $tr("settings.warframeWatcherStopped");
</script>

<div
  class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-0 py-0.5 text-xs text-text-secondary"
  data-warframe-watcher
>
  <span
    role="status"
    class={$view.failed || $view.running === false ? "text-warning" : ""}
    data-warframe-watcher-status
    data-running={$view.running === null ? "unknown" : String($view.running)}
  >
    {label}
  </span>
  <button
    type="button"
    class="btn-secondary btn-sm"
    disabled={$view.restarting}
    on:click={() => void watcher.restart()}
    data-warframe-watcher-restart
  >
    {$tr("settings.warframeWatcherRestart")}
  </button>
</div>
