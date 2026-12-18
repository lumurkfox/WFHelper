import { describe, expect, it, vi } from "vitest";
import {
  emptyTimerForm,
  formBase,
  formSchedule,
  formToDraft,
  onWindowRegainsFocus,
  presetForm,
  recallOpenTimerForm,
  rememberOpenTimerForm,
  restoreToggleOnFailure,
  scheduleSummary,
  testNotSentKey,
  timerStoreWarningKey,
  timersMuted,
  timersSectionView,
  timerToForm,
  toLocalInput,
  upcomingTimers,
  weekdayOptions,
} from "../../../../src/lib/world/customTimers.js";
import type { CustomTimer } from "../../../../config/shared/customTimers.js";
import type { NotificationChannelState } from "../../../../config/shared/notifications.js";
import type { Translator } from "../../../../src/lib/i18n.js";

const t: Translator = (key, params) =>
  params ? `${key}(${Object.values(params).join(",")})` : key;
const NOW = new Date(2026, 11, 15, 13, 47, 30).getTime();

describe("custom timer form", () => {
  it("starts as every day at midnight local time", () => {
    const form = emptyTimerForm(NOW);
    expect(formSchedule(form)).toEqual({ kind: "daily", minutes: 0, utc: false });
    expect(form.start).toBe("2026-12-15T00:00");
    expect(formToDraft(form)).toBeNull(); // no name yet
  });

  it("builds each kind of schedule from the fields", () => {
    const base = { ...emptyTimerForm(NOW), name: "  Yonta  ", notes: " plumes " };
    expect(formToDraft({ ...base, repeat: "interval", hours: "8" })).toEqual({
      name: "Yonta",
      notes: "plumes",
      enabled: true,
      schedule: { kind: "interval", hours: 8, anchorMs: new Date(2026, 11, 15).getTime() },
    });
    expect(formSchedule({ ...base, repeat: "daily", time: "18:30", utc: true })).toEqual({
      kind: "daily",
      minutes: 18 * 60 + 30,
      utc: true,
    });
    expect(formSchedule({ ...base, repeat: "weekly", weekday: "0", time: "07:05" })).toEqual({
      kind: "weekly",
      weekday: 0,
      minutes: 425,
      utc: false,
    });
  });

  it("waits on incomplete fields", () => {
    const base = emptyTimerForm(NOW);
    expect(formSchedule({ ...base, repeat: "interval", hours: "" })).toBeNull();
    expect(formSchedule({ ...base, repeat: "interval", hours: "200" })).toBeNull();
    expect(formSchedule({ ...base, repeat: "interval", hours: "2.5" })).toBeNull();
    expect(formSchedule({ ...base, repeat: "interval", start: "" })).toBeNull();
    expect(formSchedule({ ...base, repeat: "daily", time: "" })).toBeNull();
    expect(formSchedule({ ...base, repeat: "daily", time: "25:00" })).toBeNull();
  });

  it("round-trips a saved timer through the editor", () => {
    const saved = {
      id: "abcd1234",
      name: "Weekly",
      notes: "",
      enabled: false,
      schedule: { kind: "weekly" as const, weekday: 1, minutes: 0, utc: true },
    };
    expect(formToDraft(timerToForm(saved, NOW))).toEqual(saved);
    const interval = {
      ...saved,
      schedule: {
        kind: "interval" as const,
        hours: 6,
        anchorMs: new Date(2026, 0, 1, 2).getTime(),
      },
    };
    expect(formToDraft(timerToForm(interval, NOW))).toEqual(interval);
  });

  it("keeps the exact stored anchor when the start field is left as shown", () => {
    // Restart stamps "now + hours", seconds and milliseconds included.
    const anchorMs = new Date(2026, 11, 15, 14, 3, 27, 412).getTime();
    const saved = {
      id: "abcd1234",
      name: "Forma",
      notes: "",
      enabled: true,
      schedule: { kind: "interval" as const, hours: 23, anchorMs },
    };
    const form = timerToForm(saved, NOW);
    expect(form.start).toBe("2026-12-15T14:03");
    expect(formToDraft(form)).toEqual(saved);
    // Editing hours leaves the start field alone, so the anchor is kept.
    expect(formSchedule({ ...form, hours: "12" })).toEqual({
      kind: "interval",
      hours: 12,
      anchorMs,
    });
    // Typing a start time, even the same minute, is the player's own value.
    expect(formSchedule({ ...form, start: "2026-12-15T15:00" })).toEqual({
      kind: "interval",
      hours: 23,
      anchorMs: new Date(2026, 11, 15, 15, 0).getTime(),
    });
  });

  it("remembers the saved copy it was opened from, apart from later edits to the form", () => {
    const saved = {
      id: "abcd1234",
      name: "Forma",
      notes: "claim",
      enabled: true,
      schedule: { kind: "daily" as const, minutes: 30, utc: true },
    };
    const form = timerToForm(saved, NOW);
    expect(form.source).toEqual({ name: "Forma", notes: "claim", schedule: saved.schedule });
    expect(form.source?.schedule).not.toBe(saved.schedule);
    expect(emptyTimerForm(NOW).source).toBeNull();
    expect(presetForm("dailyReset", NOW, t).source).toBeNull();
  });

  it("fills presets: game resets in UTC, a Forma 23 hours from now", () => {
    expect(formSchedule(presetForm("dailyReset", NOW, t))).toEqual({
      kind: "daily",
      minutes: 0,
      utc: true,
    });
    expect(formSchedule(presetForm("weeklyReset", NOW, t))).toEqual({
      kind: "weekly",
      weekday: 1,
      minutes: 0,
      utc: true,
    });
    const forma = presetForm("forma", NOW, t);
    expect(forma.name).toBe("stats.resource.forma");
    expect(formSchedule(forma)).toEqual({
      kind: "interval",
      hours: 23,
      anchorMs: new Date(2026, 11, 16, 12, 47).getTime(),
    });
  });

  it("writes datetime-local values in local time", () => {
    expect(toLocalInput(new Date(2026, 0, 2, 3, 4).getTime())).toBe("2026-01-02T03:04");
  });
});

describe("custom timer summaries", () => {
  it("says when each kind rings", () => {
    expect(scheduleSummary({ kind: "daily", minutes: 0, utc: true }, t, "en-GB")).toBe(
      "customTimers.summaryDailyUtc(00:00)",
    );
    expect(scheduleSummary({ kind: "daily", minutes: 0, utc: true }, t, "en-US")).toBe(
      "customTimers.summaryDailyUtc(12:00 AM)",
    );
    expect(scheduleSummary({ kind: "daily", minutes: 615, utc: false }, t, "en-GB")).toBe(
      "customTimers.summaryDaily(10:15)",
    );
    expect(scheduleSummary({ kind: "weekly", weekday: 1, minutes: 0, utc: true }, t, "en-GB")).toBe(
      "customTimers.summaryWeeklyUtc(Monday,00:00)",
    );
    expect(
      scheduleSummary(
        { kind: "interval", hours: 8, anchorMs: new Date(2026, 0, 1, 2).getTime() },
        t,
        "en-GB",
      ),
    ).toBe("customTimers.summaryInterval(8,02:00)");
  });

  it("lists weekdays Monday first", () => {
    const days = weekdayOptions("en");
    expect(days.map((d) => d.value)).toEqual(["1", "2", "3", "4", "5", "6", "0"]);
    expect(days[0].label).toBe("Monday");
    expect(days[6].label).toBe("Sunday");
  });
});

describe("test notification result", () => {
  it("shows a line for every outcome except a sent one", () => {
    expect(testNotSentKey("sent")).toBeNull();
    expect(testNotSentKey("gameGated")).toBe("customTimers.testGameGated");
    expect(testNotSentKey("notRouted")).toBe("customTimers.testNotRouted");
    expect(testNotSentKey("unsupported")).toBe("customTimers.testUnsupported");
    expect(testNotSentKey("missing")).toBe("customTimers.testFailed");
  });
});

describe("restoreToggleOnFailure", () => {
  it("puts the checkbox back to the timer's state when the change did not go through", () => {
    const input = { checked: false };
    restoreToggleOnFailure(input, true, false);
    expect(input.checked).toBe(true);
  });

  it("leaves the checkbox as flipped when the change went through", () => {
    const input = { checked: false };
    restoreToggleOnFailure(input, true, true);
    expect(input.checked).toBe(false);
  });
});

describe("onWindowRegainsFocus", () => {
  function fakeTarget() {
    const listeners = new Map<string, Set<() => void>>();
    return {
      listeners,
      visibilityState: "hidden",
      addEventListener: (type: string, listener: () => void) => {
        listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
      },
      removeEventListener: (type: string, listener: () => void) => {
        listeners.get(type)?.delete(listener);
      },
      fire: (type: string) => listeners.get(type)?.forEach((listener) => listener()),
    };
  }

  it("refreshes on focus and when the window becomes visible, not when it hides", () => {
    const win = fakeTarget();
    const doc = fakeTarget();
    const refresh = vi.fn();
    onWindowRegainsFocus(refresh, win, doc);

    win.fire("focus");
    expect(refresh).toHaveBeenCalledTimes(1);
    doc.visibilityState = "hidden";
    doc.fire("visibilitychange");
    expect(refresh).toHaveBeenCalledTimes(1);
    doc.visibilityState = "visible";
    doc.fire("visibilitychange");
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("stops listening once cleaned up", () => {
    const win = fakeTarget();
    const doc = fakeTarget();
    const refresh = vi.fn();
    const stop = onWindowRegainsFocus(refresh, win, doc);
    stop();

    win.fire("focus");
    doc.visibilityState = "visible";
    doc.fire("visibilitychange");
    expect(refresh).not.toHaveBeenCalled();
    expect(win.listeners.get("focus")?.size).toBe(0);
    expect(doc.listeners.get("visibilitychange")?.size).toBe(0);
  });
});

describe("the section after a failed read", () => {
  const ready = {
    loaded: true,
    loadFailed: false,
    store: "ok" as const,
    count: 0,
    formOpen: false,
  };

  it("shows the first-run help and the new-timer button after a read that worked", () => {
    expect(timersSectionView(ready)).toEqual({ showEmpty: true, showNew: true, showRetry: false });
  });

  it("hides the first-run help and the new-timer button, and offers a retry, while the read has failed", () => {
    expect(timersSectionView({ ...ready, loadFailed: true })).toEqual({
      showEmpty: false,
      showNew: false,
      showRetry: true,
    });
  });

  it("shows the help again once a later read works", () => {
    const failed = timersSectionView({ ...ready, loadFailed: true });
    const recovered = timersSectionView({ ...ready, loadFailed: false });
    expect(failed.showEmpty).toBe(false);
    expect(recovered).toEqual({ showEmpty: true, showNew: true, showRetry: false });
  });

  it("shows no help before the first read, with timers listed, with an open editor or a recovered file", () => {
    expect(timersSectionView({ ...ready, loaded: false }).showEmpty).toBe(false);
    expect(timersSectionView({ ...ready, count: 2 }).showEmpty).toBe(false);
    expect(timersSectionView({ ...ready, formOpen: true })).toMatchObject({
      showEmpty: false,
      showNew: false,
    });
    expect(timersSectionView({ ...ready, store: "recovered" }).showEmpty).toBe(false);
  });
});

describe("the open editor outside the component", () => {
  it("hands a fresh mount the editor that was open, with the copy it was opened from", () => {
    rememberOpenTimerForm(null);
    const form = timerToForm(
      {
        id: "abcd1234",
        name: "Forma",
        notes: "",
        enabled: true,
        schedule: { kind: "interval", hours: 23, anchorMs: NOW },
      },
      NOW,
    );
    rememberOpenTimerForm({ ...form, name: "Forma (typed)" });
    const recalled = recallOpenTimerForm();
    expect(recalled).toEqual({ ...form, name: "Forma (typed)" });
    expect(recalled?.source?.name).toBe("Forma");
  });

  it("keeps what was written apart from later edits to either copy", () => {
    const form = { ...emptyTimerForm(NOW), name: "Dinner" };
    rememberOpenTimerForm(form);
    form.name = "changed after";
    const recalled = recallOpenTimerForm();
    expect(recalled?.name).toBe("Dinner");
    if (recalled) recalled.name = "changed again";
    expect(recallOpenTimerForm()?.name).toBe("Dinner");
  });

  it("returns nothing once the editor is saved or cancelled", () => {
    rememberOpenTimerForm({ ...emptyTimerForm(NOW), name: "Dinner" });
    rememberOpenTimerForm(null);
    expect(recallOpenTimerForm()).toBeNull();
  });
});

describe("save payload for the IPC bridge", () => {
  const timer = {
    id: "t1",
    name: "Forma",
    notes: "",
    enabled: true,
    schedule: { kind: "interval" as const, hours: 23, anchorMs: NOW },
  };

  it("has no base for a new timer", () => {
    expect(formBase(emptyTimerForm(NOW))).toBeUndefined();
  });

  it("copies the saved timer into plain data that structured clone accepts", () => {
    const form = timerToForm(timer, NOW);
    // A reactive state proxy cannot be structured-cloned, which is what the IPC bridge does.
    const proxied = {
      ...form,
      source: new Proxy(form.source!, {}) as typeof form.source,
    };
    if (proxied.source) {
      proxied.source = new Proxy(
        { ...proxied.source, schedule: new Proxy(proxied.source.schedule, {}) },
        {},
      );
    }
    expect(() => structuredClone(proxied.source)).toThrow();
    const base = formBase(proxied);
    expect(base).toEqual({ name: "Forma", notes: "", schedule: timer.schedule });
    expect(() => structuredClone(base)).not.toThrow();
    expect(base).not.toBe(proxied.source);
    expect(base?.schedule).not.toBe(proxied.source?.schedule);
  });
});

describe("upcomingTimers", () => {
  const HOUR = 3_600_000;
  const timer = (id: string, enabled: boolean, anchorMs: number): CustomTimer => ({
    id,
    name: id,
    notes: "",
    enabled,
    schedule: { kind: "interval", hours: 24, anchorMs },
  });

  it("lists switched-on timers soonest first with the time left", () => {
    const rows = upcomingTimers(
      [
        timer("late", true, NOW + 5 * HOUR),
        timer("off", false, NOW + HOUR),
        timer("soon", true, NOW + 2 * HOUR),
      ],
      NOW,
    );
    expect(rows.map((row) => row.timer.id)).toEqual(["soon", "late"]);
    expect(rows[0]).toMatchObject({ next: NOW + 2 * HOUR, left: 2 * HOUR });
  });

  it("moves a timer that just rang on to its next ring", () => {
    const [row] = upcomingTimers([timer("rang", true, NOW - HOUR)], NOW);
    expect(row?.left).toBe(23 * HOUR);
  });
});

describe("timersMuted", () => {
  function channels(
    route: { native: boolean; webhook: boolean },
    discordConfigured = false,
  ): NotificationChannelState {
    const status = (configured: boolean) => ({ configured, masked: "" });
    const toggles = { native: true, webhook: false };
    return {
      webhooks: { discord: status(discordConfigured), generic: status(false) },
      sources: {
        worldState: toggles,
        arbiSchedule: toggles,
        whisper: toggles,
        tradeToast: toggles,
        marketAlerts: toggles,
        test: toggles,
        inventorySelections: toggles,
        customTimers: route,
      },
      nativeOnlyWhileGameRunning: false,
      discordPingUserId: "",
    };
  }

  it("is quiet while routing is unknown, so no wrong warning shows", () => {
    expect(timersMuted(null)).toBe(false);
  });

  it("is quiet while desktop notifications are on", () => {
    expect(timersMuted(channels({ native: true, webhook: false }))).toBe(false);
  });

  it("is muted when neither desktop nor a webhook is on", () => {
    expect(timersMuted(channels({ native: false, webhook: false }))).toBe(true);
  });

  it("needs a configured webhook behind the webhook toggle", () => {
    expect(timersMuted(channels({ native: false, webhook: true }, false))).toBe(true);
    expect(timersMuted(channels({ native: false, webhook: true }, true))).toBe(false);
  });
});

describe("timerStoreWarningKey", () => {
  it("has no warning for a file that was read cleanly", () => {
    expect(timerStoreWarningKey("ok")).toBeNull();
  });

  it("names a recovered file and a locked one differently", () => {
    expect(timerStoreWarningKey("recovered")).toBe("customTimers.storeRecovered");
    expect(timerStoreWarningKey("locked")).toBe("customTimers.storeLocked");
  });
});
