<script lang="ts">
  import { onMount } from "svelte";
  import CollapsibleSection from "../CollapsibleSection.svelte";
  import { invoke, on } from "../../lib/ipc.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { timeTo } from "../../lib/format.js";
  import { clockStore } from "../../lib/timers.js";
  import { loadCollapsedSections, toggleCollapsedSection } from "../../lib/world/useWorldView.js";
  import {
    emptyTimerForm,
    formSchedule,
    formBase,
    formToDraft,
    nextRingLabel,
    onWindowRegainsFocus,
    presetForm,
    recallOpenTimerForm,
    rememberOpenTimerForm,
    restoreToggleOnFailure,
    scheduleSummary,
    testNotSentKey,
    timersSectionView,
    timerToForm,
    weekdayOptions,
    type TimerForm,
    type TimerPreset,
  } from "../../lib/world/customTimers.js";
  import {
    MAX_CUSTOM_TIMERS,
    MAX_TIMER_NAME_LENGTH,
    MAX_TIMER_NOTES_LENGTH,
    nextTimerFireMs,
    type CustomTimer,
    type CustomTimerStoreState,
  } from "../../../config/shared/customTimers.js";
  import type { NotificationChannelState } from "../../../config/shared/notifications.js";

  /** Under an hour reads as warning, under ten minutes as danger, as on the tracker. */
  const URGENT_MS = 60 * 60_000;
  const CRITICAL_MS = 10 * 60_000;
  const PRESETS: TimerPreset[] = ["dailyReset", "weeklyReset", "forma"];

  const clock = clockStore(1000);
  const nowMs = $derived($clock);

  let timers = $state<CustomTimer[]>([]);
  let store = $state<CustomTimerStoreState>("ok");
  let loaded = $state(false);
  /** The last read of the saved timers failed, so the empty list is not known to be real. */
  let loadFailed = $state(false);
  let collapsed = $state<Record<string, boolean>>(loadCollapsedSections());
  /** The open editor, or null when none is open. It outlives this component, which
   *  a layout change remounts, so it starts from the one left open. */
  let form = $state<TimerForm | null>(recallOpenTimerForm());
  let busy = $state(false);
  let error = $state("");
  let channels = $state<NotificationChannelState | null>(null);
  let testedId = $state<string | null>(null);

  /** The file could not be read or copied aside: every change is refused until restart. */
  const locked = $derived(store === "locked");
  const draftSchedule = $derived(form ? formSchedule(form) : null);
  const canSave = $derived(
    !!form && !!form.name.trim() && draftSchedule !== null && !busy && !locked,
  );
  const view = $derived(
    timersSectionView({ loaded, loadFailed, store, count: timers.length, formOpen: !!form }),
  );
  const full = $derived(timers.length >= MAX_CUSTOM_TIMERS);
  const weekdays = $derived(weekdayOptions($locale));
  // Unknown (a popout that cannot read routing) shows no warning rather than a wrong one.
  const muted = $derived.by(() => {
    if (!channels) return false;
    const route = channels.sources.customTimers;
    if (route.native) return false;
    return !(route.webhook && Object.values(channels.webhooks).some((w) => w.configured));
  });
  const rows = $derived(
    timers.map((timer) => {
      const next = nextTimerFireMs(timer.schedule, nowMs);
      return { timer, next, left: next - nowMs };
    }),
  );

  /** Settings can change routing in another window, so this is read again on return;
   *  a failed read keeps what was last known. */
  async function refreshChannels(): Promise<void> {
    try {
      channels = await invoke("getNotificationChannels");
    } catch {
      /* keep the previous routing */
    }
  }

  $effect(() => {
    rememberOpenTimerForm(form ? $state.snapshot(form) : null);
  });

  /** Reads the saved timers; a failure keeps the error showing and hides what
   *  would let the player add to a list that was never read. */
  async function load(): Promise<void> {
    try {
      const snapshot = await invoke("getCustomTimers");
      timers = snapshot.timers;
      store = snapshot.store;
      loadFailed = false;
      error = "";
    } catch {
      loadFailed = true;
      error = $tr("customTimers.loadFailed");
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void (async () => {
      await load();
      await refreshChannels();
    })();
    const stopFocus = onWindowRegainsFocus(() => void refreshChannels());
    const stopUpdates = on("custom-timers-updated", (next) => {
      timers = next;
      // A broadcast means a read works; the file's state is read again, as the
      // failed read never reported it.
      if (loadFailed) {
        loadFailed = false;
        error = "";
        void load();
      }
    });
    return () => {
      stopFocus();
      stopUpdates();
    };
  });

  async function run(task: () => Promise<CustomTimer[] | null>): Promise<boolean> {
    busy = true;
    error = "";
    try {
      const next = await task();
      if (!next) {
        error = $tr("customTimers.saveFailed");
        return false;
      }
      timers = next;
      return true;
    } catch {
      error = $tr("customTimers.saveFailed");
      return false;
    } finally {
      busy = false;
    }
  }

  async function save(): Promise<void> {
    if (!form) return;
    const draft = formToDraft(form);
    if (!draft) return;
    const base = formBase(form);
    if (await run(() => invoke("saveCustomTimer", draft, base))) form = null;
  }

  function startNew(preset?: TimerPreset): void {
    if (locked) return;
    error = "";
    form = preset ? presetForm(preset, Date.now(), $tr) : emptyTimerForm(Date.now());
  }

  function edit(timer: CustomTimer): void {
    if (locked) return;
    error = "";
    form = timerToForm(timer, Date.now());
  }

  /** Counts an interval timer again from now, as when a new Forma goes in. */
  function restart(timer: CustomTimer): void {
    const schedule = timer.schedule;
    if (schedule.kind !== "interval" || locked) return;
    const anchorMs = Date.now() + schedule.hours * 60 * 60_000;
    void run(() => invoke("saveCustomTimer", { ...timer, schedule: { ...schedule, anchorMs } }));
  }

  async function test(timer: CustomTimer): Promise<void> {
    try {
      const result = await invoke("testCustomTimer", timer.id);
      const notSent = testNotSentKey(result);
      if (notSent) {
        error = $tr(notSent);
        return;
      }
      error = "";
      testedId = timer.id;
      setTimeout(() => {
        if (testedId === timer.id) testedId = null;
      }, 2500);
    } catch {
      error = $tr("customTimers.testFailed");
    }
  }
</script>

<div class="timers-section" data-custom-timers>
  <CollapsibleSection
    title={$tr("customTimers.title")}
    collapsed={collapsed["custom-timers"]}
    onToggle={() => (collapsed = toggleCollapsedSection(collapsed, "custom-timers"))}
  >
    <div class="timers-card">
      <div class="timers-head">
        <p class="timers-hint">{$tr("customTimers.hint")}</p>
        {#if view.showNew}
          <button
            class="btn-secondary btn-sm"
            data-timer-new
            disabled={full || busy || locked}
            title={full ? $tr("customTimers.full", { max: String(MAX_CUSTOM_TIMERS) }) : null}
            onclick={() => startNew()}>{$tr("customTimers.new")}</button
          >
        {/if}
      </div>

      {#if muted}
        <p class="timers-warning" data-timers-muted>{$tr("customTimers.muted")}</p>
      {/if}

      {#if store === "recovered"}
        <p class="timers-warning" data-timers-recovered>{$tr("customTimers.storeRecovered")}</p>
      {:else if locked}
        <p class="timers-warning" data-timers-locked>{$tr("customTimers.storeLocked")}</p>
      {/if}

      {#if view.showEmpty}
        <div class="timers-empty" data-timers-empty>
          <p class="m-0">{$tr("customTimers.empty")}</p>
          <div class="timers-presets">
            <span class="timers-presets-label">{$tr("customTimers.quickStart")}</span>
            {#each PRESETS as preset (preset)}
              <button
                class="timers-chip"
                data-timer-preset={preset}
                onclick={() => startNew(preset)}
                >{$tr(
                  preset === "dailyReset"
                    ? "world.dailyReset"
                    : preset === "weeklyReset"
                      ? "customTimers.presetWeeklyReset"
                      : "stats.resource.forma",
                )}</button
              >
            {/each}
          </div>
        </div>
      {/if}

      {#each rows as row (row.timer.id)}
        {@const timer = row.timer}
        <div class="timers-row" class:timers-row--off={!timer.enabled} data-timer={timer.id}>
          <input
            type="checkbox"
            checked={timer.enabled}
            disabled={busy || locked}
            title={timer.enabled ? $tr("customTimers.turnOff") : $tr("customTimers.turnOn")}
            aria-label={timer.enabled ? $tr("customTimers.turnOff") : $tr("customTimers.turnOn")}
            data-timer-toggle
            onchange={async (event) => {
              // The target is gone once the call returns.
              const input = event.currentTarget;
              const ok = await run(() => invoke("setCustomTimerEnabled", timer.id, input.checked));
              restoreToggleOnFailure(input, timer.enabled, ok);
            }}
          />
          <div class="timers-text">
            <span class="timers-name">{timer.name}</span>
            <span class="timers-detail" title={timer.notes || null}
              >{scheduleSummary(timer.schedule, $tr, $locale)}{timer.notes
                ? ` · ${timer.notes}`
                : ""}</span
            >
          </div>
          {#if testedId === timer.id}
            <span class="timers-sent" data-timer-sent>{$tr("customTimers.sent")}</span>
          {/if}
          <span
            class="timers-time"
            class:timers-time--warn={timer.enabled && row.left < URGENT_MS}
            class:timers-time--crit={timer.enabled && row.left < CRITICAL_MS}
            title={$tr("customTimers.nextRing", { when: nextRingLabel(row.next, $locale) })}
            data-timer-countdown>{timeTo(new Date(row.next), nowMs)}</span
          >
          {#if timer.schedule.kind === "interval"}
            <button
              class="timers-icon"
              title={$tr("customTimers.restart")}
              aria-label={$tr("customTimers.restart")}
              disabled={busy || locked}
              data-timer-restart
              onclick={() => restart(timer)}>↻</button
            >
          {/if}
          <button
            class="timers-icon"
            title={$tr("nav.testNotificationTitle")}
            aria-label={$tr("nav.testNotificationTitle")}
            data-timer-test
            onclick={() => test(timer)}>🔔</button
          >
          <button
            class="timers-icon"
            title={$tr("customTimers.edit")}
            aria-label={$tr("customTimers.edit")}
            disabled={busy || locked}
            data-timer-edit
            onclick={() => edit(timer)}>✎</button
          >
          <button
            class="timers-icon timers-icon--danger"
            title={$tr("common.delete")}
            aria-label={$tr("common.delete")}
            disabled={busy || locked}
            data-timer-delete
            onclick={() => run(() => invoke("deleteCustomTimer", timer.id))}>×</button
          >
        </div>
      {/each}

      {#if form}
        <form
          class="timers-form"
          data-timer-form
          onsubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label class="timers-field timers-field--wide">
            <span>{$tr("customTimers.name")}</span>
            <input
              class="timers-input"
              type="text"
              maxlength={MAX_TIMER_NAME_LENGTH}
              placeholder={$tr("customTimers.namePlaceholder")}
              data-timer-name
              bind:value={form.name}
            />
          </label>

          <label class="timers-field">
            <span>{$tr("customTimers.repeats")}</span>
            <select class="timers-input" data-timer-repeat bind:value={form.repeat}>
              <option value="interval">{$tr("customTimers.repeatInterval")}</option>
              <option value="daily">{$tr("customTimers.repeatDaily")}</option>
              <option value="weekly">{$tr("customTimers.repeatWeekly")}</option>
            </select>
          </label>

          {#if form.repeat === "interval"}
            <label class="timers-field">
              <span>{$tr("customTimers.everyHours")}</span>
              <input
                class="timers-input timers-hours"
                type="number"
                min="1"
                max="168"
                step="1"
                data-timer-hours
                bind:value={form.hours}
              />
            </label>
            <label class="timers-field">
              <span>{$tr("customTimers.startingAt")}</span>
              <input
                class="timers-input"
                type="datetime-local"
                data-timer-start
                bind:value={form.start}
              />
            </label>
          {:else}
            {#if form.repeat === "weekly"}
              <label class="timers-field">
                <span>{$tr("customTimers.day")}</span>
                <select class="timers-input" data-timer-weekday bind:value={form.weekday}>
                  {#each weekdays as day (day.value)}
                    <option value={day.value}>{day.label}</option>
                  {/each}
                </select>
              </label>
            {/if}
            <label class="timers-field">
              <span>{$tr("customTimers.at")}</span>
              <input class="timers-input" type="time" data-timer-time bind:value={form.time} />
            </label>
            <label class="timers-field">
              <span>{$tr("customTimers.timeZone")}</span>
              <select
                class="timers-input"
                data-timer-zone
                value={form.utc ? "utc" : "local"}
                onchange={(event) => {
                  if (form) form.utc = event.currentTarget.value === "utc";
                }}
              >
                <option value="local">{$tr("customTimers.zoneLocal")}</option>
                <option value="utc">{$tr("customTimers.zoneUtc")}</option>
              </select>
            </label>
          {/if}

          <label class="timers-field timers-field--full">
            <span>{$tr("customTimers.notes")}</span>
            <input
              class="timers-input"
              type="text"
              maxlength={MAX_TIMER_NOTES_LENGTH}
              placeholder={$tr("customTimers.notesPlaceholder")}
              data-timer-notes
              bind:value={form.notes}
            />
          </label>

          <div class="timers-form-foot">
            <span class="timers-preview" data-timer-preview>
              {#if draftSchedule}
                {@const next = nextTimerFireMs(draftSchedule, nowMs)}
                {$tr("customTimers.preview", {
                  when: nextRingLabel(next, $locale),
                  left: timeTo(new Date(next), nowMs),
                })}
              {:else}
                {$tr("customTimers.incomplete")}
              {/if}
            </span>
            <button type="button" class="btn-secondary btn-sm" onclick={() => (form = null)}
              >{$tr("common.cancel")}</button
            >
            <button type="submit" class="btn-primary btn-sm" disabled={!canSave} data-timer-save
              >{$tr("common.save")}</button
            >
          </div>
        </form>
      {/if}

      {#if error}
        <p class="timers-error" data-timers-error>{error}</p>
      {/if}
      {#if view.showRetry}
        <div>
          <button class="btn-secondary btn-sm" data-timers-retry onclick={() => void load()}
            >{$tr("common.retry")}</button
          >
        </div>
      {/if}
    </div>
  </CollapsibleSection>
</div>

<style>
  .timers-section {
    padding: 0.35rem 0 0.85rem;
  }

  .timers-card {
    background: color-mix(in srgb, var(--bg-raised) 55%, transparent);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .timers-head {
    align-items: center;
    background: color-mix(in srgb, var(--bg-deep) 45%, transparent);
    border-bottom: 1px solid var(--border);
    display: flex;
    gap: 0.75rem;
    justify-content: space-between;
    padding: 0.42rem 0.75rem;
  }

  .timers-hint {
    color: var(--text-secondary);
    font-size: 0.74rem;
    margin: 0;
  }

  .timers-warning,
  .timers-error {
    font-size: 0.74rem;
    margin: 0;
    padding: 0.4rem 0.75rem;
  }

  .timers-warning {
    background: color-mix(in srgb, var(--warning) 8%, transparent);
    border-bottom: 1px solid var(--border);
    color: var(--warning);
  }

  .timers-error {
    color: var(--danger);
  }

  .timers-empty {
    color: var(--text-secondary);
    display: flex;
    flex-direction: column;
    font-size: 0.8rem;
    gap: 0.5rem;
    padding: 0.7rem 0.75rem;
  }

  .timers-presets {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .timers-presets-label {
    font-size: 0.72rem;
  }

  .timers-chip {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
    border-radius: 999px;
    color: var(--accent);
    font-size: 0.72rem;
    padding: 0.12rem 0.6rem;
    transition: border-color 0.15s;
  }

  .timers-chip:hover {
    border-color: var(--accent);
  }

  .timers-row {
    align-items: center;
    display: flex;
    gap: 0.5rem;
    padding: 0.38rem 0.75rem;
    transition: background-color 0.12s;
  }

  .timers-row + .timers-row {
    border-top: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
  }

  .timers-row:hover {
    background: color-mix(in srgb, var(--accent) 4%, transparent);
  }

  .timers-row--off .timers-text,
  .timers-row--off .timers-time {
    opacity: 0.45;
  }

  .timers-text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
  }

  .timers-name {
    color: var(--text-primary);
    font-size: 0.86rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .timers-detail {
    color: var(--text-secondary);
    font-size: 0.72rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .timers-sent {
    color: var(--accent);
    flex-shrink: 0;
    font-size: 0.7rem;
  }

  .timers-time {
    color: var(--text-secondary);
    flex-shrink: 0;
    font-family: var(--font-display);
    font-size: 0.72rem;
    letter-spacing: 0.02em;
    min-width: 3.4rem;
    text-align: right;
    white-space: nowrap;
  }

  .timers-time--warn {
    color: var(--warning);
  }

  .timers-time--crit {
    color: var(--danger);
  }

  .timers-icon {
    align-items: center;
    background: color-mix(in srgb, var(--bg-raised) 70%, transparent);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    display: inline-flex;
    flex-shrink: 0;
    font-size: 0.72rem;
    height: 1.35rem;
    justify-content: center;
    min-width: 1.35rem;
    transition:
      border-color 0.15s,
      color 0.15s;
  }

  .timers-icon:disabled {
    cursor: default;
    opacity: 0.4;
  }

  .timers-icon:not(:disabled):hover {
    border-color: var(--border-strong);
    color: var(--text-primary);
  }

  .timers-icon--danger:not(:disabled):hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  .timers-form {
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 0.75rem;
    padding: 0.65rem 0.75rem;
  }

  .timers-row + .timers-form,
  .timers-head + .timers-form {
    border-top: none;
  }

  .timers-field {
    color: var(--text-secondary);
    display: flex;
    flex-direction: column;
    font-size: 0.7rem;
    gap: 0.2rem;
  }

  .timers-field--wide {
    flex: 1 1 14rem;
  }

  .timers-field--full {
    flex: 1 1 100%;
  }

  .timers-input {
    background: color-mix(in srgb, var(--bg-deep) 60%, transparent);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-primary);
    font-size: 0.8rem;
    padding: 0.2rem 0.35rem;
  }

  .timers-hours {
    width: 4.5rem;
  }

  .timers-form-foot {
    align-items: center;
    display: flex;
    flex: 1 1 100%;
    gap: 0.5rem;
  }

  .timers-preview {
    color: var(--text-secondary);
    flex: 1 1 auto;
    font-size: 0.74rem;
  }
</style>
