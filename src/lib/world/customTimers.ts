import {
  nextTimerFireMs,
  type CustomTimer,
  type CustomTimerBase,
  type CustomTimerStoreState,
  type CustomTimerDraft,
  type TestCustomTimerResult,
  type TimerSchedule,
} from "../../../config/shared/customTimers.js";
import type { NotificationChannelState } from "../../../config/shared/notifications.js";
import { formatNamedDate, type DateFormatOrder } from "../dateFormat.js";
import type { MessageKey, Translator } from "../i18n.js";

/** A Forma takes 23 hours in the Foundry (the recipe's buildTime is 82800 s). */
const FORMA_BUILD_HOURS = 23;

type TimerRepeat = TimerSchedule["kind"];

/** The editor's fields, all strings so they bind straight to inputs. */
export interface TimerForm {
  id: string | null;
  name: string;
  notes: string;
  enabled: boolean;
  repeat: TimerRepeat;
  /** Interval: whole hours between rings. */
  hours: string;
  /** Interval: one ring, as a datetime-local value in the player's time zone. */
  start: string;
  /** Daily and weekly: wall-clock "HH:MM". */
  time: string;
  /** Weekly: 0 (Sunday) to 6. */
  weekday: string;
  utc: boolean;
  /** The saved timer as the editor was opened from it, or null for a new one.
   *  Sent with the save so main applies only what the player changed, and kept
   *  so an untouched start field keeps the stored anchor to the millisecond. */
  source: CustomTimerBase | null;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** A datetime-local value for `ms` in the player's own time zone. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function minutesToTime(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h < 24 && m < 60 ? h * 60 + m : null;
}

function startOfToday(nowMs: number): number {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** A blank editor: every day at midnight, local time. */
export function emptyTimerForm(nowMs: number): TimerForm {
  return {
    id: null,
    name: "",
    notes: "",
    enabled: true,
    repeat: "daily",
    hours: "8",
    start: toLocalInput(startOfToday(nowMs)),
    time: "00:00",
    weekday: "1",
    utc: false,
    source: null,
  };
}

/** The editor filled from a saved timer, keeping sensible values in the unused fields. */
export function timerToForm(timer: CustomTimerDraft & { id: string }, nowMs: number): TimerForm {
  const form: TimerForm = {
    ...emptyTimerForm(nowMs),
    id: timer.id,
    name: timer.name,
    notes: timer.notes,
    enabled: timer.enabled,
    repeat: timer.schedule.kind,
    source: { name: timer.name, notes: timer.notes, schedule: { ...timer.schedule } },
  };
  const s = timer.schedule;
  if (s.kind === "interval")
    return { ...form, hours: String(s.hours), start: toLocalInput(s.anchorMs) };
  const base = { ...form, time: minutesToTime(s.minutes), utc: s.utc };
  return s.kind === "weekly" ? { ...base, weekday: String(s.weekday) } : base;
}

/** The schedule the editor describes, or null while a field is incomplete. */
export function formSchedule(form: TimerForm): TimerSchedule | null {
  if (form.repeat === "interval") {
    const hours = Number(form.hours);
    const anchorMs = new Date(form.start).getTime();
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) return null;
    if (!form.start || !Number.isFinite(anchorMs)) return null;
    // The field shows the anchor to the minute; left as it was shown, the
    // stored anchor (which may carry seconds) stays exactly as it is.
    const stored = form.source?.schedule;
    if (stored?.kind === "interval" && form.start === toLocalInput(stored.anchorMs)) {
      return { kind: "interval", hours, anchorMs: stored.anchorMs };
    }
    return { kind: "interval", hours, anchorMs };
  }
  const minutes = timeToMinutes(form.time);
  if (minutes === null) return null;
  if (form.repeat === "daily") return { kind: "daily", minutes, utc: form.utc };
  const weekday = Number(form.weekday);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return null;
  return { kind: "weekly", weekday, minutes, utc: form.utc };
}

export function formToDraft(form: TimerForm): CustomTimerDraft | null {
  const schedule = formSchedule(form);
  const name = form.name.trim();
  if (!schedule || !name) return null;
  return {
    ...(form.id ? { id: form.id } : {}),
    name,
    notes: form.notes.trim(),
    enabled: form.enabled,
    schedule,
  };
}

/** The saved copy the editor was opened from, as plain data for the save call.
 *  The editor's state is a reactive proxy, which cannot cross the IPC bridge
 *  (structured clone rejects a proxy), so the fields are copied one by one. */
export function formBase(form: TimerForm): CustomTimerBase | undefined {
  const source = form.source;
  if (!source) return undefined;
  return { name: source.name, notes: source.notes, schedule: { ...source.schedule } };
}

/** The open editor, kept outside the component: moving the section across a
 *  layout breakpoint remounts it, and an edit half typed must survive that.
 *  Module scope is one per renderer window, which is the lifetime wanted. */
let openForm: TimerForm | null = null;

function cloneTimerForm(form: TimerForm): TimerForm {
  const source = form.source;
  return {
    ...form,
    source: source ? { ...source, schedule: { ...source.schedule } } : null,
  };
}

/** Records the open editor (with the saved copy it was opened from), or null
 *  once it is saved or cancelled. */
export function rememberOpenTimerForm(form: TimerForm | null): void {
  openForm = form ? cloneTimerForm(form) : null;
}

/** The editor that was open when the section was last shown, or null. */
export function recallOpenTimerForm(): TimerForm | null {
  return openForm ? cloneTimerForm(openForm) : null;
}

/** True when custom timers reach neither a desktop notification nor a configured
 *  webhook. Unknown routing (a window that could not read it) is not muted, so no
 *  warning beats a wrong one. */
export function timersMuted(channels: NotificationChannelState | null): boolean {
  if (!channels) return false;
  const route = channels.sources.customTimers;
  if (route.native) return false;
  return !(
    route.webhook &&
    (Object.values(channels.webhooks).some((w) => w.configured) ||
      Boolean(channels.discordSourceWebhooks?.customTimers?.configured))
  );
}

/** The warning for a timer file that was not read cleanly, or null when it was. */
export function timerStoreWarningKey(store: CustomTimerStoreState): MessageKey | null {
  if (store === "ok") return null;
  return store === "recovered" ? "customTimers.storeRecovered" : "customTimers.storeLocked";
}

/** What the section shows around its list, given how the first read went. A
 *  failed read leaves an empty list that is not the player's real one, so the
 *  first-run help and every way to add a timer wait until a read works. */
export function timersSectionView(state: {
  loaded: boolean;
  loadFailed: boolean;
  store: CustomTimerStoreState;
  count: number;
  formOpen: boolean;
}): { showEmpty: boolean; showNew: boolean; showRetry: boolean } {
  return {
    showEmpty:
      state.loaded &&
      !state.loadFailed &&
      state.store === "ok" &&
      state.count === 0 &&
      !state.formOpen,
    showNew: !state.formOpen && !state.loadFailed,
    showRetry: state.loadFailed,
  };
}

/** Quick starts for common timers; the names come from the caller's language. */
export type TimerPreset = "dailyReset" | "weeklyReset" | "forma";

export function presetForm(preset: TimerPreset, nowMs: number, t: Translator): TimerForm {
  const blank = emptyTimerForm(nowMs);
  if (preset === "dailyReset") {
    return { ...blank, name: t("world.dailyReset"), repeat: "daily", utc: true };
  }
  if (preset === "weeklyReset") {
    return {
      ...blank,
      name: t("customTimers.presetWeeklyReset"),
      repeat: "weekly",
      weekday: "1",
      utc: true,
    };
  }
  // Counted from when the Forma was started.
  return {
    ...blank,
    name: t("stats.resource.forma"),
    notes: t("customTimers.presetFormaNotes"),
    repeat: "interval",
    hours: String(FORMA_BUILD_HOURS),
    start: toLocalInput(Math.floor(nowMs / 60_000) * 60_000 + FORMA_BUILD_HOURS * 60 * 60_000),
  };
}

function weekdayName(weekday: number, locale: string): string {
  // 2024-01-07 was a Sunday, so adding the weekday lands on the right day.
  const day = new Date(Date.UTC(2024, 0, 7 + weekday, 12));
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(day);
}

function clockLabel(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(ms);
}

/** A wall-clock time in the locale's own 12- or 24-hour style, with no zone shift. */
function wallClockLabel(minutes: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(Date.UTC(2024, 0, 1, 0, minutes));
}

/** "Every 8 h from 02:00", "Every day at 00:00 UTC", "Every Monday at 18:30". */
export function scheduleSummary(schedule: TimerSchedule, t: Translator, locale: string): string {
  if (schedule.kind === "interval") {
    return t("customTimers.summaryInterval", {
      hours: String(schedule.hours),
      time: clockLabel(schedule.anchorMs, locale),
    });
  }
  const time = wallClockLabel(schedule.minutes, locale);
  if (schedule.kind === "daily") {
    return schedule.utc
      ? t("customTimers.summaryDailyUtc", { time })
      : t("customTimers.summaryDaily", { time });
  }
  const day = weekdayName(schedule.weekday, locale);
  return schedule.utc
    ? t("customTimers.summaryWeeklyUtc", { day, time })
    : t("customTimers.summaryWeekly", { day, time });
}

/** The next ring as the player's own date and time, for a tooltip. */
export function nextRingLabel(ms: number, locale: string, order: DateFormatOrder = "dmy"): string {
  return formatNamedDate(ms, order, locale, { weekday: "short", time: true });
}

export function weekdayOptions(locale: string): Array<{ value: string; label: string }> {
  // Monday first: the game's weekly reset is Monday, so that is where players look.
  return [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    value: String(day),
    label: weekdayName(day, locale),
  }));
}

/** The line to show when a test notification did not go out, or null once it was sent. */
export function testNotSentKey(result: TestCustomTimerResult): MessageKey | null {
  if (result === "sent") return null;
  if (result === "gameGated") return "customTimers.testGameGated";
  if (result === "notRouted") return "customTimers.testNotRouted";
  if (result === "unsupported") return "customTimers.testUnsupported";
  return "customTimers.testFailed";
}

/** After a switch is flipped in the row: the browser has already moved the
 *  checkbox, and when the change was refused the list is unchanged, so Svelte
 *  has nothing to re-render. Puts the box back to the timer's real state. */
export function restoreToggleOnFailure(
  input: { checked: boolean },
  enabled: boolean,
  succeeded: boolean,
): void {
  if (!succeeded) input.checked = enabled;
}

interface FocusSource {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

/** Calls `refresh` whenever the window regains focus or becomes visible again,
 *  which is when a change made in another window (Settings) is worth re-reading.
 *  Returns the cleanup. */
export function onWindowRegainsFocus(
  refresh: () => void,
  win: FocusSource = window,
  doc: FocusSource & { visibilityState: string } = document,
): () => void {
  const onFocus = (): void => refresh();
  const onVisible = (): void => {
    if (doc.visibilityState === "visible") refresh();
  };
  win.addEventListener("focus", onFocus);
  doc.addEventListener("visibilitychange", onVisible);
  return () => {
    win.removeEventListener("focus", onFocus);
    doc.removeEventListener("visibilitychange", onVisible);
  };
}

/** Switched-on timers, soonest ring first; ties keep the player's own order. */
export function upcomingTimers(
  timers: readonly CustomTimer[],
  nowMs: number,
): Array<{ timer: CustomTimer; next: number; left: number }> {
  return timers
    .filter((timer) => timer.enabled)
    .map((timer) => {
      const next = nextTimerFireMs(timer.schedule, nowMs);
      return { timer, next, left: next - nowMs };
    })
    .sort((a, b) => a.next - b.next);
}
