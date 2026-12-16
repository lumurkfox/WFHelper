/**
 * Player-made timers: a name, a schedule and optional notes. Main rings each
 * enabled timer when its schedule comes round; the World view lists them with a
 * countdown. The schedule maths lives here so both sides agree on "next".
 */
import { NOTIFICATION_BODY_MAX_CHARS } from "./notifications";

/** Every N hours, counted from a fixed starting moment. */
interface IntervalSchedule {
  kind: "interval";
  hours: number;
  /** Epoch ms of one ring; every other ring is a whole number of periods away. */
  anchorMs: number;
}

/** Once a day at a wall-clock time, in the player's own time zone or in UTC. */
interface DailySchedule {
  kind: "daily";
  /** Minutes after midnight, 0-1439. */
  minutes: number;
  utc: boolean;
}

/** Once a week on a weekday (0 = Sunday) at a wall-clock time. */
interface WeeklySchedule {
  kind: "weekly";
  weekday: number;
  minutes: number;
  utc: boolean;
}

export type TimerSchedule = IntervalSchedule | DailySchedule | WeeklySchedule;

export interface CustomTimer {
  id: string;
  name: string;
  notes: string;
  enabled: boolean;
  schedule: TimerSchedule;
}

/** What the renderer sends to create (no id) or replace (with id) a timer. */
export interface CustomTimerDraft {
  id?: string;
  name: string;
  notes: string;
  enabled: boolean;
  schedule: TimerSchedule;
}

/** The fields a player edits: what the editor holds a copy of while it is open. */
export interface CustomTimerBase {
  name: string;
  notes: string;
  schedule: TimerSchedule;
}

/** How a test notification went: sent, held back by the player's routing, the
 *  "only while Warframe is running" gate or a system with no desktop
 *  notifications, or the timer no longer exists. */
export type TestCustomTimerResult = "sent" | "notRouted" | "gameGated" | "unsupported" | "missing";

/** How the timer file fared when it was read: "recovered" when the file could
 *  not be read in full (a copy of it was kept next to it), "locked" when it could
 *  not be read or copied aside, so nothing may replace it this session. */
export type CustomTimerStoreState = "ok" | "recovered" | "locked";

/** What the renderer gets when it opens the section. */
export interface CustomTimersSnapshot {
  timers: CustomTimer[];
  store: CustomTimerStoreState;
}

export const MAX_CUSTOM_TIMERS = 50;
export const MAX_TIMER_NAME_LENGTH = 60;
export const MAX_TIMER_NOTES_LENGTH = 300;
const MIN_INTERVAL_HOURS = 1;
const MAX_INTERVAL_HOURS = 168;
/** The furthest moment a JS Date can hold; beyond it, formatting a ring throws. */
const MAX_DATE_MS = 8.64e15;

const HOUR_MS = 60 * 60_000;
const DAY_MINUTES = 24 * 60;
const ID_PATTERN = /^[a-z0-9]{4,24}$/;

function wholeIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

/** A schedule from disk or IPC, or null when it cannot be rung reliably. */
export function normaliseSchedule(value: unknown): TimerSchedule | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.kind === "interval") {
    const hours = wholeIn(raw.hours, MIN_INTERVAL_HOURS, MAX_INTERVAL_HOURS);
    const anchorMs = raw.anchorMs;
    if (hours === null || typeof anchorMs !== "number" || !Number.isFinite(anchorMs)) return null;
    if (Math.abs(anchorMs) > MAX_DATE_MS) return null;
    return { kind: "interval", hours, anchorMs: Math.trunc(anchorMs) };
  }
  if (raw.kind === "daily" || raw.kind === "weekly") {
    const minutes = wholeIn(raw.minutes, 0, DAY_MINUTES - 1);
    if (minutes === null || typeof raw.utc !== "boolean") return null;
    if (raw.kind === "daily") return { kind: "daily", minutes, utc: raw.utc };
    const weekday = wholeIn(raw.weekday, 0, 6);
    if (weekday === null) return null;
    return { kind: "weekly", weekday, minutes, utc: raw.utc };
  }
  return null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** A draft from IPC or disk; null when it has no name or no schedule that parses.
 *  The id is kept only when well formed, so a new timer comes back with none. */
export function parseTimerDraft(
  value: unknown,
): (Omit<CustomTimer, "id"> & { id: string | null }) | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const schedule = normaliseSchedule(raw.schedule);
  const name = cleanText(raw.name, MAX_TIMER_NAME_LENGTH);
  if (!schedule || !name) return null;
  return {
    id: typeof raw.id === "string" && ID_PATTERN.test(raw.id) ? raw.id : null,
    name,
    notes: cleanText(raw.notes, MAX_TIMER_NOTES_LENGTH),
    enabled: raw.enabled !== false,
    schedule,
  };
}

/** The copy an editor was opened from; null when it does not parse, so a
 *  malformed request cannot skip the checks a draft gets. */
export function parseTimerBase(value: unknown): CustomTimerBase | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const schedule = normaliseSchedule(raw.schedule);
  const name = cleanText(raw.name, MAX_TIMER_NAME_LENGTH);
  if (!schedule || !name) return null;
  return { name, notes: cleanText(raw.notes, MAX_TIMER_NOTES_LENGTH), schedule };
}

function sameSchedule(raw: unknown, schedule: TimerSchedule): boolean {
  if (!raw || typeof raw !== "object") return false;
  const a = raw as Record<string, unknown>;
  const b = schedule as unknown as Record<string, unknown>;
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

/** Saved timers are user data from disk: keep the well-formed ones, one per id.
 *  A row that was kept is switched on only by an `enabled` that is exactly true,
 *  so a value the writer never produced cannot arm a timer. `lossy` is set when
 *  any row was dropped or any kept row's name, notes, on/off state or schedule
 *  differs from what the file held, so a rewrite would lose something. */
export function loadCustomTimers(value: unknown): { timers: CustomTimer[]; lossy: boolean } {
  if (!Array.isArray(value)) return { timers: [], lossy: true };
  const timers: CustomTimer[] = [];
  const ids = new Set<string>();
  let lossy = false;
  for (const raw of value) {
    if (timers.length >= MAX_CUSTOM_TIMERS) break;
    const draft = parseTimerDraft(raw);
    if (!draft?.id || ids.has(draft.id)) continue;
    ids.add(draft.id);
    const row = raw as Record<string, unknown>;
    const timer: CustomTimer = { ...draft, id: draft.id, enabled: row.enabled === true };
    if (
      row.name !== timer.name ||
      row.notes !== timer.notes ||
      row.enabled !== timer.enabled ||
      !sameSchedule(row.schedule, timer.schedule)
    ) {
      lossy = true;
    }
    timers.push(timer);
  }
  if (timers.length < value.length) lossy = true;
  return { timers, lossy };
}

/** Midnight of the day holding `ms`, in UTC or local time, plus `days` days and `minutes`. */
function wallClock(ms: number, utc: boolean, days: number, minutes: number): number {
  const d = new Date(ms);
  if (utc) {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, 0, minutes);
  }
  // Built from calendar fields, so a daylight-saving change keeps the wall-clock time.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, minutes).getTime();
}

/** The first ring strictly after `afterMs`. */
export function nextTimerFireMs(schedule: TimerSchedule, afterMs: number): number {
  if (schedule.kind === "interval") {
    const period = schedule.hours * HOUR_MS;
    if (afterMs < schedule.anchorMs) return schedule.anchorMs;
    const elapsed = Math.floor((afterMs - schedule.anchorMs) / period) + 1;
    return schedule.anchorMs + elapsed * period;
  }
  const weekdayNow = schedule.utc ? new Date(afterMs).getUTCDay() : new Date(afterMs).getDay();
  const step = schedule.kind === "daily" ? 1 : 7;
  let days = schedule.kind === "daily" ? 0 : (schedule.weekday - weekdayNow + 7) % 7;
  let at = wallClock(afterMs, schedule.utc, days, schedule.minutes);
  while (at <= afterMs) {
    days += step;
    at = wallClock(afterMs, schedule.utc, days, schedule.minutes);
  }
  return at;
}

/**
 * Enabled timers with a ring in (sinceMs, nowMs]. A timer whose rings were all
 * missed (the PC slept through several) is listed once, with its latest ring,
 * so waking up never floods the player.
 */
export function dueCustomTimers(
  timers: readonly CustomTimer[],
  sinceMs: number,
  nowMs: number,
): Array<{ timer: CustomTimer; firedAtMs: number }> {
  const due: Array<{ timer: CustomTimer; firedAtMs: number }> = [];
  if (!(nowMs > sinceMs)) return due;
  for (const timer of timers) {
    if (!timer.enabled) continue;
    let firedAtMs = nextTimerFireMs(timer.schedule, sinceMs);
    if (firedAtMs > nowMs) continue;
    // Walk to the last ring before now; capped so a bad anchor cannot spin.
    for (let i = 0; i < 1000; i += 1) {
      const next = nextTimerFireMs(timer.schedule, firedAtMs);
      if (next > nowMs) break;
      firedAtMs = next;
    }
    due.push({ timer, firedAtMs });
  }
  return due;
}

/** The notification body: the player's notes, or a plain line when there are none. */
export function customTimerBody(timer: Pick<CustomTimer, "notes">): string {
  return timer.notes || "Your timer is up.";
}

/** Per-timer notes kept in a combined notification; the full text is on the timer. */
const COMBINED_NOTES_CHARS = 80;
/** Room kept for the "and N more" line. */
const COMBINED_MORE_CHARS = 24;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One notification for several timers that rang in the same sweep, so the
 *  webhook queue is not flooded: a title with the count, then one line per
 *  timer with its notes. Notes go first when the list runs long, then names. */
export function combinedTimerNotification(
  timers: ReadonlyArray<Pick<CustomTimer, "name" | "notes">>,
): {
  title: string;
  body: string;
} {
  const title = `${timers.length} timers are up`;
  const names = timers.map((timer) => timer.name);
  const withNotes = timers.map((timer) => {
    const notes = clip(timer.notes.replace(/\s+/g, " ").trim(), COMBINED_NOTES_CHARS);
    return notes ? `${timer.name} - ${notes}` : timer.name;
  });
  let lines = withNotes.join("\n").length <= NOTIFICATION_BODY_MAX_CHARS ? withNotes : names;
  if (lines.join("\n").length > NOTIFICATION_BODY_MAX_CHARS) {
    const kept: string[] = [];
    let used = 0;
    for (const line of lines) {
      if (used + line.length + 1 > NOTIFICATION_BODY_MAX_CHARS - COMBINED_MORE_CHARS) break;
      kept.push(line);
      used += line.length + 1;
    }
    lines = [...kept, `and ${lines.length - kept.length} more`];
  }
  return { title, body: lines.join("\n") };
}
