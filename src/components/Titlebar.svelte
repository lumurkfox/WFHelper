<script lang="ts">
  import { onMount } from "svelte";

  import { DAY_MS } from "../lib/format.js";
  import { getPlatform, invoke, on, send } from "../lib/ipc.js";
  import { accessDeniedKeys } from "../lib/accessDenied.js";
  import { locale, tr, type MessageKey } from "../lib/i18n.js";
  import { formatNamedDate, type DateFormatOrder } from "../lib/dateFormat.js";
  import { dateFormat } from "../stores/preferences.js";
  import { useInterval } from "../lib/timers.js";
  import { APP_LOGO_URL } from "../lib/assetUrls.js";
  import WfmStatusPill from "./market/WfmStatusPill.svelte";
  import { themeSettings } from "../stores/theme.js";
  import { DEFAULT_APP_NAME } from "../config/themeDefaults.js";
  import type { HelperStatus } from "../types/ipc.js";
  import { inventoryData } from "../stores/data.js";
  import type { InventoryExportError } from "../../config/shared/inventorySource.js";

  const HELPER_STATUS_POLL_MS = 5_000;
  const INVENTORY_OLD_MS = 60 * 60 * 1000;
  const deniedKeys = accessDeniedKeys(getPlatform());

  $: logoUrl = $themeSettings.branding.logoDataUrl;
  $: appName = $themeSettings.branding.appName || DEFAULT_APP_NAME;

  let helperStatus: HelperStatus | null = null;
  let withoutInventory = false;

  // Show just the clock time, plus the date once the data is over a day old.
  function formatHelperTime(ms: number | null, localeCode: string, order: DateFormatOrder): string {
    if (!ms) return "";
    const d = new Date(ms);
    if (Date.now() - ms > DAY_MS) {
      return formatNamedDate(d, order, localeCode, { time: true, clock24: true });
    }
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  $: helperInventoryIsOld =
    Boolean(helperStatus?.inventoryLastModified) &&
    Date.now() - Number(helperStatus?.inventoryLastModified) > INVENTORY_OLD_MS;

  function helperStatusMessage(
    status: HelperStatus | null,
    isOld: boolean,
    localeCode: string,
    order: DateFormatOrder,
  ): { key: MessageKey; params?: Record<string, string | number> } {
    if (!status) return { key: "titlebar.status.unknown" };
    if (status.running) return { key: "titlebar.status.refreshing" };
    if (status.inventoryLastModified) {
      const time = formatHelperTime(status.inventoryLastModified, localeCode, order);
      return { key: isOld ? "titlebar.status.old" : "titlebar.status.ok", params: { time } };
    }
    if (status.lastRunReason === "access-denied") return { key: deniedKeys.status };
    if (status.lastRunReason === "not-logged-in") return { key: "titlebar.status.waitingLogin" };
    if (status.lastRunReason === "token-not-found") return { key: "titlebar.status.tokenNotFound" };
    if (status.lastRunReason === "game-not-running") {
      return { key: "titlebar.status.gameNotRunning" };
    }
    return { key: "titlebar.status.dataMissing" };
  }

  function helperTooltipKey(status: HelperStatus | null): MessageKey {
    if (!status) return "titlebar.tooltip.active";
    if (status.lastRunReason === "access-denied") return deniedKeys.detail;
    if (status.lastRunReason === "not-logged-in") return "titlebar.tooltip.notLoggedIn";
    if (status.lastRunReason === "token-not-found") return "titlebar.tooltip.tokenNotFound";
    if (status.lastRunReason === "game-not-running") return "titlebar.tooltip.gameNotRunning";
    return "titlebar.tooltip.active";
  }

  function computeHelperDotClass(status: HelperStatus | null, isOld: boolean): string {
    if (!status) return "bg-text-muted";
    if (status.running) return "bg-warning";
    if (status.inventoryLastModified) return isOld ? "bg-warning-dim" : "bg-success";
    return "bg-danger";
  }

  $: statusMessage = withoutInventory
    ? { key: "settings.inventorySourceNone" as const }
    : helperStatusMessage(helperStatus, helperInventoryIsOld, $locale, $dateFormat);
  $: helperStatusText = $tr(statusMessage.key, statusMessage.params);
  $: helperTooltipText = $tr(
    withoutInventory ? "setup.source.none.desc" : helperTooltipKey(helperStatus),
  );
  $: helperDotClass = withoutInventory
    ? "bg-text-muted"
    : computeHelperDotClass(helperStatus, helperInventoryIsOld);
  $: helperDotPulse = !withoutInventory && (helperStatus?.running ?? false);

  let refreshing = false;
  $: refreshDisabled = withoutInventory || refreshing || (helperStatus?.running ?? false);

  async function forceRefresh(): Promise<void> {
    if (refreshDisabled) return;
    refreshing = true;
    if (helperStatus) helperStatus = { ...helperStatus, running: true };
    try {
      await invoke("runHelperNow");
    } catch {
      // Status poll below reports the outcome.
    } finally {
      refreshing = false;
      invoke("getHelperStatus")
        .then((status) => {
          helperStatus = status;
        })
        .catch(() => {});
    }
  }

  const EXPORT_ERROR_KEYS: Record<InventoryExportError, MessageKey> = {
    noInventory: "app.noInventoryLoaded",
    noWindow: "analysis.err.noWindow",
    writeFailed: "analysis.err.exportWrite",
  };
  const EXPORT_MESSAGE_MS = 4_000;

  let exporting = false;
  let exportMessage = "";
  let exportMessageIsError = false;
  let exportMessageTimer: ReturnType<typeof setTimeout> | null = null;

  function showExportMessage(text: string, isError: boolean): void {
    exportMessage = text;
    exportMessageIsError = isError;
    if (exportMessageTimer) clearTimeout(exportMessageTimer);
    exportMessageTimer = setTimeout(() => {
      exportMessage = "";
      exportMessageTimer = null;
    }, EXPORT_MESSAGE_MS);
  }

  async function exportJson(): Promise<void> {
    if (exporting) return;
    exporting = true;
    try {
      const result = await invoke("exportInventory");
      if (result.error) {
        const error = $tr(EXPORT_ERROR_KEYS[result.error]);
        showExportMessage($tr("analysis.exportFailed", { error }), true);
      } else if (result.saved) {
        showExportMessage($tr("analysis.exportSaved", { path: result.path ?? "" }), false);
      }
    } catch {
      showExportMessage($tr("analysis.exportUnavailable"), true);
    } finally {
      exporting = false;
    }
  }

  onMount(() => {
    let sourceUpdated = false;
    const unsubscribe = on("inventory-status-updated", (status) => {
      sourceUpdated = true;
      withoutInventory = status.source === "none";
    });
    void invoke("getInventoryStatus")
      .then((status) => {
        if (!sourceUpdated) withoutInventory = status.source === "none";
      })
      .catch(() => {});
    const refreshHelperStatus = (): void => {
      invoke("getHelperStatus")
        .then((status) => {
          helperStatus = status;
        })
        .catch(() => {});
    };

    const stop = useInterval(refreshHelperStatus, HELPER_STATUS_POLL_MS, { immediate: true });
    return () => {
      unsubscribe();
      stop();
      if (exportMessageTimer) clearTimeout(exportMessageTimer);
    };
  });
</script>

<header
  class="z-50 flex h-[var(--titlebar-height)] select-none items-center justify-between border-b border-border bg-bg-deep app-region-drag"
>
  <div class="flex min-w-0 items-center gap-2 pl-3.5">
    <img
      src={logoUrl || APP_LOGO_URL}
      alt={$tr("titlebar.logoAlt")}
      class="h-4 w-4 object-contain"
    />
    <span class="shrink-0 font-display text-xs font-semibold tracking-wide text-text-secondary">
      {appName}
    </span>
    <span
      class="inline-flex min-w-0 items-center gap-1 rounded border border-border-subtle bg-surface-hover px-2 py-0.5 text-[10px] text-text-muted"
      title={helperTooltipText}
    >
      <span
        class="inline-block h-1.5 w-1.5 rounded-full {helperDotClass} {helperDotPulse
          ? 'animate-pulse'
          : ''}"
      ></span>
      <span class="overflow-hidden text-ellipsis whitespace-nowrap max-w-48"
        >{helperStatusText}</span
      >
    </span>
    {#if !withoutInventory}
      <button
        class="app-region-no-drag flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-surface-hover text-text-muted transition-[color,background-color] duration-150 hover:bg-bg-hover hover:text-text-primary disabled:cursor-default disabled:opacity-50"
        title={$tr("titlebar.refreshData")}
        aria-label={$tr("titlebar.refreshData")}
        disabled={refreshDisabled}
        on:click={forceRefresh}
      >
        <svg
          class="h-3 w-3 {refreshDisabled ? 'animate-spin' : ''}"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M10 6a4 4 0 1 1-1.2-2.85" />
          <polyline points="9.2,1.2 9.2,3.4 7,3.4" />
        </svg>
      </button>
    {/if}
    <button
      class="app-region-no-drag flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded border border-border-subtle bg-surface-hover px-1.5 text-[10px] text-text-muted transition-[color,background-color] duration-150 hover:bg-bg-hover hover:text-text-primary disabled:cursor-default disabled:opacity-50"
      title={$tr("settings.exportInventoryHint")}
      disabled={exporting || !$inventoryData}
      on:click={() => void exportJson()}
    >
      <svg
        class="h-3 w-3"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M6 1.5v6" />
        <polyline points="3.5,5 6,7.5 8.5,5" />
        <path d="M2 8.5v2h8v-2" />
      </svg>
      {$tr("analysis.exportJson")}
    </button>
    {#if exportMessage}
      <span
        class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap max-w-64 text-[10px] {exportMessageIsError
          ? 'text-danger'
          : 'text-success'}"
        title={exportMessage}>{exportMessage}</span
      >
    {/if}
  </div>
  <!-- ml-auto, because justify-between centres a third child. -->
  <div class="app-region-no-drag ml-auto flex items-center pr-2">
    <WfmStatusPill />
  </div>
  <div class="app-region-no-drag flex">
    <button
      class="flex h-[var(--titlebar-height)] w-[var(--size-titlebar-control)] cursor-pointer items-center justify-center border-0 bg-transparent text-text-secondary transition-[color,background-color] duration-150 hover:bg-bg-hover hover:text-text-primary"
      title={$tr("titlebar.minimize")}
      on:click={() => send("window-minimize")}
    >
      <svg class="h-3 w-3" viewBox="0 0 12 12"
        ><line x1="2" y1="6" x2="10" y2="6" stroke="currentColor" stroke-width="1.2" /></svg
      >
    </button>
    <button
      class="flex h-[var(--titlebar-height)] w-[var(--size-titlebar-control)] cursor-pointer items-center justify-center border-0 bg-transparent text-text-secondary transition-[color,background-color] duration-150 hover:bg-bg-hover hover:text-text-primary"
      title={$tr("titlebar.maximize")}
      on:click={() => send("window-maximize")}
    >
      <svg class="h-3 w-3" viewBox="0 0 12 12"
        ><rect
          x="2"
          y="2"
          width="8"
          height="8"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
        /></svg
      >
    </button>
    <button
      class="flex h-[var(--titlebar-height)] w-[var(--size-titlebar-control)] cursor-pointer items-center justify-center border-0 bg-transparent text-text-secondary transition-[color,background-color] duration-150 hover:bg-danger hover:text-text-primary"
      title={$tr("common.close")}
      on:click={() => send("window-close")}
    >
      <svg class="h-3 w-3" viewBox="0 0 12 12">
        <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.2" />
        <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" stroke-width="1.2" />
      </svg>
    </button>
  </div>
</header>
