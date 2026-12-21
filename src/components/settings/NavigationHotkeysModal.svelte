<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";

  import ModalShell from "../ModalShell.svelte";
  import ThemedButton from "../ThemedButton.svelte";
  import { tr } from "../../lib/i18n.js";
  import {
    NAVIGATION_SECTIONS,
    captureHotkeyFromEvent,
    subtabsForView,
    type NavigationHotkeyBinding,
  } from "../../lib/navigationHotkeys.js";
  import type { SidebarViewName } from "../../lib/viewRegistry.js";
  import { hotkeyRecordingActive, navigationHotkeys } from "../../stores/navigationHotkeys.js";

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  let recordingId = $state<string | null>(null);

  const duplicateHotkeys = $derived.by(() => {
    const counts = new SvelteMap<string, number>();
    for (const row of $navigationHotkeys) {
      const key = row.hotkey.trim().toLowerCase();
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const dups = new SvelteSet<string>();
    for (const [key, count] of counts) {
      if (count > 1) dups.add(key);
    }
    return dups;
  });

  function makeId(): string {
    return `hk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function addRow(): void {
    const next: NavigationHotkeyBinding = {
      id: makeId(),
      view: NAVIGATION_SECTIONS[0].view,
      subtab: "",
      hotkey: "",
    };
    navigationHotkeys.update((rows) => [...rows, next]);
  }

  function updateView(id: string, rawView: string): void {
    const view = rawView as SidebarViewName;
    navigationHotkeys.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, view, subtab: "" } : row)),
    );
  }

  function updateSubtab(id: string, subtab: string): void {
    navigationHotkeys.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, subtab } : row)),
    );
  }

  function clearHotkey(id: string): void {
    navigationHotkeys.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, hotkey: "" } : row)),
    );
  }

  function removeRow(id: string): void {
    if (recordingId === id) stopRecording();
    navigationHotkeys.update((rows) => rows.filter((row) => row.id !== id));
  }

  function onCaptureKeyDown(e: KeyboardEvent): void {
    if (!recordingId) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      stopRecording();
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      clearHotkey(recordingId);
      stopRecording();
      return;
    }
    const captured = captureHotkeyFromEvent(e);
    if (!captured) return;
    e.preventDefault();
    e.stopPropagation();
    const targetId = recordingId;
    navigationHotkeys.update((rows) =>
      rows.map((row) => (row.id === targetId ? { ...row, hotkey: captured } : row)),
    );
    stopRecording();
  }

  function startRecording(id: string): void {
    if (recordingId === id) {
      stopRecording();
      return;
    }
    if (!recordingId) {
      window.addEventListener("keydown", onCaptureKeyDown, true);
    }
    recordingId = id;
    hotkeyRecordingActive.set(true);
  }

  function stopRecording(): void {
    recordingId = null;
    hotkeyRecordingActive.set(false);
    window.removeEventListener("keydown", onCaptureKeyDown, true);
  }

  onDestroy(() => {
    stopRecording();
  });
</script>

<ModalShell ariaLabel={$tr("settings.hotkeysTitle")} {onClose}>
  <div
    class="detail-panel flex max-h-[82vh] w-[780px] max-w-[94vw] flex-col overflow-hidden"
    data-nav-hotkeys-modal
  >
    <header class="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
      <div class="min-w-0">
        <h2 class="m-0 font-display text-xl font-bold text-text-primary">
          {$tr("settings.hotkeysTitle")}
        </h2>
        <p class="m-0 mt-0.5 text-xs text-text-muted">
          {$tr("settings.hotkeysModalHint")}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span data-nav-hotkey-add>
          <ThemedButton size="compact" onClick={addRow}>
            {$tr("settings.hotkeysAdd")}
          </ThemedButton>
        </span>
        <button type="button" class="btn-sm btn-secondary" onclick={onClose}>
          {$tr("common.close")}
        </button>
      </div>
    </header>

    <div
      class="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 border-b border-border-subtle px-4 py-2 text-[0.7rem] font-semibold uppercase tracking-wide text-text-muted"
    >
      <span>{$tr("settings.hotkeysColSection")}</span>
      <span>{$tr("settings.hotkeysColSubsection")}</span>
      <span>{$tr("settings.hotkeysColHotkey")}</span>
      <span class="w-8"></span>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {#if $navigationHotkeys.length === 0}
        <div
          class="rounded-lg border border-dashed border-border bg-bg-base/40 px-4 py-8 text-center text-sm text-text-muted"
          data-nav-hotkeys-empty
        >
          {$tr("settings.hotkeysEmpty")}
        </div>
      {:else}
        <div class="grid gap-2">
          {#each $navigationHotkeys as row (row.id)}
            {@const subtabs = subtabsForView(row.view)}
            {@const isRecording = recordingId === row.id}
            {@const isDuplicate =
              row.hotkey.trim() !== "" && duplicateHotkeys.has(row.hotkey.trim().toLowerCase())}
            <div
              class="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2"
              data-nav-hotkey-row={row.id}
            >
              <select
                class="h-8 w-full min-w-0 cursor-pointer rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] bg-bg-surface px-2 text-xs text-text-primary outline-none focus:border-accent-dim"
                aria-label={$tr("settings.hotkeysColSection")}
                value={row.view}
                onchange={(e) => updateView(row.id, (e.currentTarget as HTMLSelectElement).value)}
              >
                {#each NAVIGATION_SECTIONS as section (section.view)}
                  <option value={section.view}>{$tr(section.labelKey)}</option>
                {/each}
              </select>

              {#if subtabs.length > 0}
                <select
                  class="h-8 w-full min-w-0 cursor-pointer rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] bg-bg-surface px-2 text-xs text-text-primary outline-none focus:border-accent-dim"
                  aria-label={$tr("settings.hotkeysColSubsection")}
                  value={row.subtab}
                  onchange={(e) =>
                    updateSubtab(row.id, (e.currentTarget as HTMLSelectElement).value)}
                >
                  <option value="">{$tr("common.default")}</option>
                  {#each subtabs as subtab (subtab.key)}
                    <option value={subtab.key}>{$tr(subtab.labelKey)}</option>
                  {/each}
                </select>
              {:else}
                <div></div>
              {/if}

              <div class="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  data-nav-hotkey-record
                  class="h-8 min-w-0 flex-1 truncate rounded-[var(--radius-md)] border px-2 text-left text-xs transition-colors cursor-pointer {isRecording
                    ? 'border-accent bg-accent/15 text-accent'
                    : isDuplicate
                      ? 'border-warning/70 bg-bg-surface text-warning'
                      : 'border-[color:var(--ui-control-border)] bg-bg-surface text-text-primary hover:border-border-strong'}"
                  title={isDuplicate ? $tr("settings.hotkeysDuplicate") : undefined}
                  onclick={() => startRecording(row.id)}
                >
                  {#if isRecording}
                    {$tr("settings.hotkeysPressKeys")}
                  {:else if row.hotkey}
                    {row.hotkey}
                  {:else}
                    <span class="text-text-muted">{$tr("settings.hotkeysNotSet")}</span>
                  {/if}
                </button>
                {#if row.hotkey}
                  <button
                    type="button"
                    class="flex h-8 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-border bg-bg-surface text-xs text-text-muted hover:border-border-strong hover:text-text-primary"
                    title={$tr("settings.hotkeysClear")}
                    aria-label={$tr("settings.hotkeysClear")}
                    onclick={() => clearHotkey(row.id)}
                  >
                    ×
                  </button>
                {/if}
              </div>

              <button
                type="button"
                class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-border bg-bg-surface text-sm text-text-muted hover:border-danger/60 hover:text-danger"
                title={$tr("settings.hotkeysRemove")}
                aria-label={$tr("settings.hotkeysRemove")}
                onclick={() => removeRow(row.id)}
              >
                ×
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</ModalShell>
