import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tmpDir: string;

const atomic = vi.hoisted(() => ({ fail: false }));
const logged = vi.hoisted(() => ({ lines: [] as string[] }));

vi.mock("../../services/logger", () => ({
  withScope: () => {
    const record = (...args: unknown[]) => logged.lines.push(args.join(" "));
    return { info: record, warn: record, error: record, debug: () => {} };
  },
}));

// Lets a test make the next save fail the way a full or locked disk does.
vi.mock("../../services/atomicFile", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../services/atomicFile")>();
  return {
    ...real,
    writeFileAtomicSync: (file: string, data: string | Uint8Array) => {
      if (atomic.fail) throw new Error("disk full");
      real.writeFileAtomicSync(file, data);
    },
  };
});

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name !== "userData") throw new Error(`unexpected getPath(${name})`);
      return tmpDir;
    },
  },
}));

import {
  combinedTimerNotification,
  customTimerBody,
  dueCustomTimers,
  MAX_CUSTOM_TIMERS,
  MAX_TIMER_NOTES_LENGTH,
  nextTimerFireMs,
  loadCustomTimers,
  normaliseSchedule,
  parseTimerDraft,
  type CustomTimer,
} from "../../config/shared/customTimers";
import {
  _checkForTest,
  _resetCustomTimersForTest,
  deleteCustomTimer,
  getCustomTimers,
  getCustomTimersSnapshot,
  initCustomTimers,
  saveCustomTimer,
  setCustomTimerEnabled,
  testCustomTimer,
} from "../../services/customTimers";
import { NOTIFICATION_BODY_MAX_CHARS, type DispatchReach } from "../../config/shared/notifications";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
// Monday 2026-12-14 10:30 UTC.
const MON_1030_UTC = Date.UTC(2026, 11, 14, 10, 30);

function timer(overrides: Partial<CustomTimer> = {}): CustomTimer {
  return {
    id: "abcd1234",
    name: "Loid Voca",
    notes: "",
    enabled: true,
    schedule: { kind: "interval", hours: 8, anchorMs: Date.UTC(2026, 11, 14, 0, 0) },
    ...overrides,
  };
}

describe("nextTimerFireMs", () => {
  it("steps an interval from its anchor, strictly after the given moment", () => {
    const schedule = { kind: "interval" as const, hours: 8, anchorMs: Date.UTC(2026, 11, 14) };
    expect(nextTimerFireMs(schedule, MON_1030_UTC)).toBe(Date.UTC(2026, 11, 14, 16));
    // Exactly on a ring: the next one, never the same one again.
    expect(nextTimerFireMs(schedule, Date.UTC(2026, 11, 14, 16))).toBe(Date.UTC(2026, 11, 15, 0));
  });

  it("rings a future anchor first", () => {
    const anchorMs = MON_1030_UTC + 3 * DAY;
    expect(nextTimerFireMs({ kind: "interval", hours: 24, anchorMs }, MON_1030_UTC)).toBe(anchorMs);
  });

  it("rings a UTC daily timer later today, or tomorrow once passed", () => {
    expect(nextTimerFireMs({ kind: "daily", minutes: 18 * 60, utc: true }, MON_1030_UTC)).toBe(
      Date.UTC(2026, 11, 14, 18),
    );
    expect(nextTimerFireMs({ kind: "daily", minutes: 0, utc: true }, MON_1030_UTC)).toBe(
      Date.UTC(2026, 11, 15, 0),
    );
  });

  it("rings a local daily timer on the local wall clock", () => {
    const now = new Date(2026, 5, 10, 9, 0).getTime();
    expect(nextTimerFireMs({ kind: "daily", minutes: 8 * 60 + 15, utc: false }, now)).toBe(
      new Date(2026, 5, 11, 8, 15).getTime(),
    );
  });

  it("rings a UTC weekly timer on its weekday", () => {
    // Weekly reset: Monday 00:00 UTC. It is Monday 10:30, so next Monday.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 1, minutes: 0, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 21, 0));
    // Later the same Monday still counts as this week.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 1, minutes: 11 * 60, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 14, 11));
    // Sunday is six days on.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 0, minutes: 60, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 20, 1));
  });
});

describe("schedule and timer parsing", () => {
  it("rejects schedules that cannot be rung", () => {
    expect(normaliseSchedule({ kind: "interval", hours: 0, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 169, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 1.5, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 2, anchorMs: Number.NaN })).toBeNull();
    expect(normaliseSchedule({ kind: "daily", minutes: 1440, utc: true })).toBeNull();
    expect(normaliseSchedule({ kind: "daily", minutes: 60 })).toBeNull();
    expect(normaliseSchedule({ kind: "weekly", weekday: 7, minutes: 0, utc: true })).toBeNull();
    expect(normaliseSchedule({ kind: "monthly" })).toBeNull();
    expect(normaliseSchedule(null)).toBeNull();
  });

  it("trims names and notes, and needs a name", () => {
    const draft = parseTimerDraft({
      name: `  ${"x".repeat(80)}  `,
      notes: "  go  ",
      schedule: { kind: "daily", minutes: 0, utc: true },
    });
    expect(draft?.name).toHaveLength(60);
    expect(draft?.notes).toBe("go");
    expect(draft?.enabled).toBe(true);
    expect(draft?.id).toBeNull();
    expect(
      parseTimerDraft({ name: "   ", schedule: { kind: "daily", minutes: 0, utc: true } }),
    ).toBeNull();
  });

  it("keeps well-formed saved timers once each, up to the cap", () => {
    const saved = [
      timer(),
      timer(), // duplicate id
      { ...timer({ id: "efgh5678" }), schedule: { kind: "daily" } }, // broken schedule
      { ...timer({ id: "BAD ID" }) },
      "junk",
      ...Array.from({ length: MAX_CUSTOM_TIMERS + 5 }, (_, i) => timer({ id: `zz${1000 + i}` })),
    ];
    const kept = loadCustomTimers(saved).timers;
    expect(kept[0]).toEqual(timer());
    expect(kept).toHaveLength(MAX_CUSTOM_TIMERS);
    expect(kept.some((t) => t.id === "efgh5678" || t.id === "BAD ID")).toBe(false);
    expect(loadCustomTimers("nope").timers).toEqual([]);
  });
});

describe("dueCustomTimers", () => {
  it("lists a ring inside the window and skips disabled timers", () => {
    const ring = Date.UTC(2026, 11, 14, 16);
    const on = timer();
    const off = timer({ id: "off00000", enabled: false });
    expect(dueCustomTimers([on, off], ring - 1000, ring + 1000)).toEqual([
      { timer: on, firedAtMs: ring },
    ]);
    expect(dueCustomTimers([on], ring, ring + 1000)).toEqual([]);
  });

  it("rings once for a sleep that missed several rings, with the latest one", () => {
    const since = Date.UTC(2026, 11, 14, 1);
    const now = Date.UTC(2026, 11, 15, 10);
    // 08:00, 16:00, 00:00 and 08:00 were all missed; one entry, dated the last.
    expect(dueCustomTimers([timer()], since, now)).toEqual([
      { timer: timer(), firedAtMs: Date.UTC(2026, 11, 15, 8) },
    ]);
  });

  it("does nothing when time has not moved forward", () => {
    expect(dueCustomTimers([timer()], MON_1030_UTC, MON_1030_UTC)).toEqual([]);
    expect(dueCustomTimers([timer()], MON_1030_UTC, MON_1030_UTC - 1)).toEqual([]);
  });

  it("lists every timer in one combined notification, trimming long notes", () => {
    const { title, body } = combinedTimerNotification([
      { name: "Yonta", notes: "" },
      { name: "Loid", notes: `Spend\nVoca ${"x".repeat(200)}` },
    ]);
    expect(title).toBe("2 timers are up");
    const [first, second] = body.split("\n");
    expect(first).toBe("Yonta");
    expect(second.startsWith("Loid - Spend Voca xxx")).toBe(true);
    expect(second.length).toBeLessThan(100);
  });

  it("drops notes, then whole lines, when a combined notification runs long", () => {
    const timers = Array.from({ length: 50 }, (_, i) => ({
      name: `${"N".repeat(58)}${i}`.slice(0, 60),
      notes: "n".repeat(300),
    }));
    const { body } = combinedTimerNotification(timers);
    expect(body.length).toBeLessThanOrEqual(NOTIFICATION_BODY_MAX_CHARS);
    expect(body).toMatch(/\nand \d+ more$/);
    expect(body).not.toContain("nnn");
  });

  it("fits the combined body in what the notification history keeps, names intact", () => {
    const timers = Array.from({ length: 50 }, (_, i) => ({
      name: `Timer ${i} ${"N".repeat(20)}`,
      notes: `notes for ${i} ${"n".repeat(60)}`,
    }));
    const { body } = combinedTimerNotification(timers);
    expect(NOTIFICATION_BODY_MAX_CHARS).toBe(500);
    expect(body.length).toBeLessThanOrEqual(NOTIFICATION_BODY_MAX_CHARS);
    const lines = body.split("\n");
    const more = lines.pop()!;
    const hidden = Number(/^and (\d+) more$/.exec(more)?.[1]);
    expect(hidden).toBeGreaterThan(0);
    expect(lines).toHaveLength(timers.length - hidden);
    lines.forEach((line, i) => expect(line).toBe(timers[i].name));
  });

  it("keeps notes while the whole list fits the history limit", () => {
    const timers = Array.from({ length: 4 }, (_, i) => ({ name: `T${i}`, notes: `note ${i}` }));
    expect(combinedTimerNotification(timers).body).toBe(
      "T0 - note 0\nT1 - note 1\nT2 - note 2\nT3 - note 3",
    );
  });

  it("uses the notes as the notification body", () => {
    expect(customTimerBody({ notes: "Spend Voca" })).toBe("Spend Voca");
    expect(customTimerBody({ notes: "" })).toBe("Your timer is up.");
  });
});

describe("custom timer service", () => {
  let notify: ReturnType<typeof vi.fn<(title: string, body: string) => void>>;
  let broadcast: ReturnType<typeof vi.fn<(timers: CustomTimer[]) => void>>;
  let reach: ReturnType<typeof vi.fn<() => DispatchReach>>;
  const storeFile = (): string => path.join(tmpDir, "custom-timers.json");

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-custom-timers-"));
    _resetCustomTimersForTest();
    notify = vi.fn();
    broadcast = vi.fn();
    reach = vi.fn(() => "delivers" as const);
    atomic.fail = false;
    logged.lines.length = 0;
  });

  afterEach(() => {
    _resetCustomTimersForTest();
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const backups = (): string[] =>
    fs
      .readdirSync(tmpDir)
      .filter((name) => name.startsWith("custom-timers.json.corrupt-"))
      .map((name) => path.join(tmpDir, name));

  /** Makes only the store file unreadable, the way a permission error or a lock would. */
  const failReadsOfStore = () => {
    const realRead = fs.readFileSync;
    return vi.spyOn(fs, "readFileSync").mockImplementation(((
      file: fs.PathOrFileDescriptor,
      ...rest
    ) => {
      if (file === storeFile()) {
        throw Object.assign(new Error("locked"), { code: "EACCES" });
      }
      return (realRead as (...args: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync);
  };

  const daily = (minutes: number) => ({ kind: "daily" as const, minutes, utc: true });

  it("saves, edits, toggles and deletes, persisting and broadcasting each change", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    const created = saveCustomTimer({ name: "Yonta", notes: "", schedule: daily(0) });
    expect(created).toHaveLength(1);
    const id = created![0].id;
    expect(broadcast).toHaveBeenLastCalledWith(created);
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).timers).toEqual(created);

    const edited = saveCustomTimer({ id, name: "Yonta plumes", notes: "", schedule: daily(60) });
    expect(edited).toHaveLength(1);
    expect(edited![0]).toMatchObject({ id, name: "Yonta plumes" });

    expect(setCustomTimerEnabled(id, false)![0].enabled).toBe(false);
    expect(deleteCustomTimer(id)).toEqual([]);
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).timers).toEqual([]);
  });

  it("refuses bad input without touching the list", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(saveCustomTimer({ name: "", schedule: daily(0) })).toBeNull();
    expect(saveCustomTimer({ name: "x", schedule: { kind: "daily" } })).toBeNull();
    expect(saveCustomTimer({ id: "nosuch00", name: "x", schedule: daily(0) })).toBeNull();
    expect(setCustomTimerEnabled("nosuch00", true)).toBeNull();
    expect(setCustomTimerEnabled(42, true)).toBeNull();
    expect(deleteCustomTimer("nosuch00")).toBeNull();
    expect(testCustomTimer("nosuch00")).toBe("missing");
    expect(getCustomTimers()).toEqual([]);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("stops at the timer cap", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    for (let i = 0; i < MAX_CUSTOM_TIMERS; i += 1) {
      expect(saveCustomTimer({ name: `t${i}`, schedule: daily(i) })).not.toBeNull();
    }
    expect(saveCustomTimer({ name: "one more", schedule: daily(0) })).toBeNull();
    expect(getCustomTimers()).toHaveLength(MAX_CUSTOM_TIMERS);
  });

  it("loads saved timers and never rings for a ring that passed before launch", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(getCustomTimers()).toEqual([timer()]);
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 20));
    expect(notify).not.toHaveBeenCalled();
  });

  it("rings when a ring comes round, once", () => {
    fs.writeFileSync(
      storeFile(),
      JSON.stringify({ schemaVersion: 1, timers: [timer({ notes: "Spend Voca" })] }),
    );
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 20));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("Loid Voca", "Spend Voca");
  });

  it("does not ring for a ring the player just scheduled over", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 14, 18, 0, 3));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 17, 59, 55));
    // Saved three seconds after 18:00 for an 18:00 daily: the next ring is tomorrow.
    saveCustomTimer({ name: "Dinner", schedule: daily(18 * 60) });
    _checkForTest(Date.UTC(2026, 11, 14, 18, 0, 10));
    expect(notify).not.toHaveBeenCalled();
    _checkForTest(Date.UTC(2026, 11, 15, 18, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("ignores a clock set backwards", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 17));
    _checkForTest(Date.UTC(2026, 11, 14, 12));
    _checkForTest(Date.UTC(2026, 11, 14, 12, 0, 15));
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends a test notification on request", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(testCustomTimer("abcd1234")).toBe("sent");
    expect(notify).toHaveBeenCalledWith("Loid Voca", "Your timer is up.");
  });

  it("does not notify for a test the routing would drop, and says why", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    reach.mockReturnValue("gameGated");
    expect(testCustomTimer("abcd1234")).toBe("gameGated");
    reach.mockReturnValue("notRouted");
    expect(testCustomTimer("abcd1234")).toBe("notRouted");
    expect(notify).not.toHaveBeenCalled();
  });

  it("survives a corrupt store file and keeps a copy of it", () => {
    fs.writeFileSync(storeFile(), "{not json");
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(getCustomTimers()).toEqual([]);
    expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toHaveLength(1);
    expect(backups()).toHaveLength(1);
    expect(fs.readFileSync(backups()[0], "utf8")).toBe("{not json");
  });

  it("keeps the file when it cannot be read, by copying it aside before the next save", () => {
    const original = JSON.stringify({ schemaVersion: 1, timers: [timer()] });
    fs.writeFileSync(storeFile(), original);
    failReadsOfStore();
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(getCustomTimers()).toEqual([]);
    expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toHaveLength(1);
    expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([original]);
  });

  it("refuses every change when an unreadable file cannot be copied aside", () => {
    const original = JSON.stringify({ schemaVersion: 1, timers: [timer()] });
    fs.writeFileSync(storeFile(), original);
    const readSpy = failReadsOfStore();
    vi.spyOn(fs, "copyFileSync").mockImplementation(() => {
      throw new Error("copy blocked");
    });
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toBeNull();
    expect(saveCustomTimer({ id: "abcd1234", name: "Edit", schedule: daily(0) })).toBeNull();
    expect(setCustomTimerEnabled("abcd1234", false)).toBeNull();
    expect(deleteCustomTimer("abcd1234")).toBeNull();
    readSpy.mockRestore();
    expect(fs.readFileSync(storeFile(), "utf8")).toBe(original);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("starts fresh without a copy when there is no file yet", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(saveCustomTimer({ name: "First", schedule: daily(0) })).toHaveLength(1);
    expect(backups()).toEqual([]);
  });

  it("changes nothing, broadcasts nothing and returns null when a save cannot be written", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    const created = saveCustomTimer({ name: "Yonta", schedule: daily(0) })!;
    const id = created[0].id;
    broadcast.mockClear();
    atomic.fail = true;

    expect(saveCustomTimer({ name: "Another", schedule: daily(5) })).toBeNull();
    expect(saveCustomTimer({ id, name: "Renamed", schedule: daily(0) })).toBeNull();
    expect(setCustomTimerEnabled(id, false)).toBeNull();
    expect(deleteCustomTimer(id)).toBeNull();

    expect(getCustomTimers()).toEqual(created);
    expect(broadcast).not.toHaveBeenCalled();
    atomic.fail = false;
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).timers).toEqual(created);
  });

  it("keeps a timer switched off when the editor saves its older copy", () => {
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    const id = saveCustomTimer({ name: "Yonta", schedule: daily(0) })![0].id;
    // The editor opened while the timer was on, then the row was switched off.
    setCustomTimerEnabled(id, false);
    const saved = saveCustomTimer({
      id,
      name: "Yonta plumes",
      enabled: true,
      schedule: daily(0),
    });
    expect(saved![0]).toMatchObject({ name: "Yonta plumes", enabled: false });
    expect(getCustomTimers()[0].enabled).toBe(false);
  });

  it("rings a timer once for a ring the clock crossed twice", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
    // The clock steps back past 16:00 and runs forward over it again.
    _checkForTest(Date.UTC(2026, 11, 14, 15, 30));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
    // The next real ring still comes.
    _checkForTest(Date.UTC(2026, 11, 15, 0, 0, 5));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("forgets a deleted timer's last ring, so a new timer with that id rings", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 14, 15, 59, 50));
    // Pin the id so the second timer is the same one as far as the service can tell.
    vi.spyOn(Math, "random").mockReturnValue(0.123456789012);
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    const first = saveCustomTimer({ name: "Dinner", schedule: daily(16 * 60) })![0].id;
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
    deleteCustomTimer(first);
    _checkForTest(Date.UTC(2026, 11, 14, 15, 30));
    const second = saveCustomTimer({ name: "Dinner", schedule: daily(16 * 60) })![0].id;
    expect(second).toBe(first);
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("still rings a ring that fell before a rename but after the last sweep", () => {
    vi.useFakeTimers();
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    // 16:00 passed; at 16:00:08 the player renames the timer before the 16:00:15 sweep.
    vi.setSystemTime(Date.UTC(2026, 11, 14, 16, 0, 8));
    saveCustomTimer({ ...timer(), name: "Loid Voca (renamed)" });
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 15));
    expect(notify).toHaveBeenCalledWith("Loid Voca (renamed)", "Your timer is up.");
  });

  it("does not ring for a ring a changed schedule skipped over", () => {
    vi.useFakeTimers();
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers: [timer()] }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    vi.setSystemTime(Date.UTC(2026, 11, 14, 16, 0, 8));
    saveCustomTimer({ ...timer(), schedule: { kind: "interval", hours: 8, anchorMs: 0 } });
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 15));
    expect(notify).not.toHaveBeenCalled();
  });

  it("restarts the count when a timer is switched back on", () => {
    vi.useFakeTimers();
    fs.writeFileSync(
      storeFile(),
      JSON.stringify({ schemaVersion: 1, timers: [timer({ enabled: false })] }),
    );
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    vi.setSystemTime(Date.UTC(2026, 11, 14, 16, 0, 8));
    setCustomTimerEnabled("abcd1234", true);
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 15));
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends one combined notification when many timers ring in the same sweep", () => {
    const timers = Array.from({ length: 12 }, (_, i) =>
      timer({ id: `many${1000 + i}`, name: `Timer number ${i}`, notes: i % 2 ? `note ${i}` : "" }),
    );
    fs.writeFileSync(storeFile(), JSON.stringify({ schemaVersion: 1, timers }));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
    const [title, body] = notify.mock.calls[0];
    expect(title).toBe("12 timers are up");
    for (let i = 0; i < 12; i += 1) expect(body).toContain(`Timer number ${i}`);
    expect(body).toContain("Timer number 1 - note 1");
  });

  it("keeps the player's words out of the log", () => {
    fs.writeFileSync(
      storeFile(),
      JSON.stringify({
        schemaVersion: 1,
        timers: [timer({ name: "Secret Name", notes: "Secret notes" })],
      }),
    );
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    const id = saveCustomTimer({
      name: "Another Secret",
      notes: "More notes",
      schedule: daily(0),
    })![1].id;
    atomic.fail = true;
    saveCustomTimer({ id, name: "Third Secret", notes: "Even more", schedule: daily(1) });
    const log = logged.lines.join("\n");
    expect(log).toContain("abcd1234");
    for (const word of ["Secret", "notes", "Even more"]) expect(log).not.toContain(word);
  });

  it("accepts only anchors a Date can hold, and keeps the sound timers beside one that is not", () => {
    expect(normaliseSchedule({ kind: "interval", hours: 8, anchorMs: 1e20 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 8, anchorMs: -1e20 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 8, anchorMs: 8.64e15 })).not.toBeNull();
    fs.writeFileSync(
      storeFile(),
      JSON.stringify({
        schemaVersion: 1,
        timers: [
          {
            ...timer({ id: "bad00001" }),
            schedule: { kind: "interval", hours: 8, anchorMs: 1e20 },
          },
          timer(),
        ],
      }),
    );
    initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
    expect(getCustomTimers()).toEqual([timer()]);
  });
  describe("saves from an editor opened earlier", () => {
    const anchor = Date.UTC(2026, 11, 14, 0, 0, 7, 321);
    const interval = (anchorMs: number) => ({ kind: "interval" as const, hours: 23, anchorMs });
    /** What an editor holds when opened on the stored timer. */
    const opened = (t: CustomTimer) => ({ name: t.name, notes: t.notes, schedule: t.schedule });

    function seedOne(): CustomTimer {
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      return saveCustomTimer({
        name: "Forma",
        notes: "claim it",
        schedule: interval(anchor),
      })![0];
    }

    it("keeps a restarted anchor when the editor only changed the name", () => {
      const original = seedOne();
      const base = opened(original);
      // The row's restart button commits a new anchor while the editor is open.
      const restarted = interval(anchor + 5 * HOUR);
      saveCustomTimer({ ...original, schedule: restarted });
      const saved = saveCustomTimer(
        { ...original, name: "Forma (2nd)", schedule: original.schedule },
        base,
      );
      expect(saved![0]).toMatchObject({ name: "Forma (2nd)", schedule: restarted });
    });

    it("keeps notes edited elsewhere when a stale editor saved only the name", () => {
      const original = seedOne();
      const base = opened(original);
      saveCustomTimer({ ...original, notes: "claim it, then rebuild" });
      const saved = saveCustomTimer({ ...original, name: "Forma (2nd)" }, base);
      expect(saved![0]).toMatchObject({ name: "Forma (2nd)", notes: "claim it, then rebuild" });
    });

    it("takes the schedule from the editor when the player changed it there", () => {
      const original = seedOne();
      const base = opened(original);
      saveCustomTimer({ ...original, name: "Renamed elsewhere" });
      const changed = interval(anchor + HOUR);
      const saved = saveCustomTimer({ ...original, schedule: changed }, base);
      expect(saved![0]).toMatchObject({ name: "Renamed elsewhere", schedule: changed });
    });

    it("refuses a base that does not parse, and a draft with no base replaces as before", () => {
      const original = seedOne();
      const draft = { ...original, name: "Forma (2nd)" };
      expect(saveCustomTimer(draft, { name: "", schedule: original.schedule })).toBeNull();
      expect(saveCustomTimer(draft, { name: "Forma", schedule: { kind: "daily" } })).toBeNull();
      expect(saveCustomTimer(draft, null)).toBeNull();
      expect(saveCustomTimer(draft, "nope")).toBeNull();
      expect(getCustomTimers()[0].name).toBe("Forma");
      expect(saveCustomTimer(draft)![0].name).toBe("Forma (2nd)");
    });
  });

  describe("a timer file that was not read in full", () => {
    const original = (): string => JSON.stringify({ schemaVersion: 1, timers: [timer()] }, null, 2);

    it("copies a file from a newer version aside before the first save, and says so", () => {
      const raw = JSON.stringify({ schemaVersion: 2, timers: [timer()], extra: { x: 1 } });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [timer()], store: "recovered" });
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
      expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toHaveLength(2);
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
    });

    it("copies a file aside when one entry in it is malformed, keeping the others", () => {
      const raw = JSON.stringify({
        schemaVersion: 1,
        timers: [timer(), { ...timer({ id: "efgh5678" }), schedule: { kind: "daily" } }],
      });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [timer()], store: "recovered" });
      expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toHaveLength(2);
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
    });

    it("copies a file aside when entries were dropped for a repeated id or the cap", () => {
      const raw = JSON.stringify({ schemaVersion: 1, timers: [timer(), timer()] });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("recovered");
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
    });

    it("copies a file aside that carries no version, since this writer always set one", () => {
      const raw = JSON.stringify({ timers: [timer()] });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("recovered");
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
    });

    it("copies a file aside when loading trims or cuts short a note, and reports it recovered", () => {
      const longNotes = "n".repeat(MAX_TIMER_NOTES_LENGTH + 40);
      const raw = JSON.stringify({ schemaVersion: 1, timers: [timer({ notes: longNotes })] });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      const snapshot = getCustomTimersSnapshot();
      expect(snapshot.store).toBe("recovered");
      expect(snapshot.timers[0].notes).toHaveLength(MAX_TIMER_NOTES_LENGTH);
      expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toHaveLength(2);
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);

      _resetCustomTimersForTest();
      fs.rmSync(backups()[0]);
      const padded = JSON.stringify({ schemaVersion: 1, timers: [timer({ name: " Loid Voca " })] });
      fs.writeFileSync(storeFile(), padded);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("recovered");
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([padded]);
    });

    it("loads a row whose enabled is not a boolean as off, copies the file aside and never rings it", () => {
      const raw = JSON.stringify({
        schemaVersion: 1,
        timers: [
          { ...timer(), enabled: "false", schedule: daily(16 * 60) },
          { ...timer({ id: "efgh5678" }), enabled: 0, schedule: daily(16 * 60) },
        ],
      });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
      const snapshot = getCustomTimersSnapshot();
      expect(snapshot.store).toBe("recovered");
      expect(snapshot.timers.map((t) => t.enabled)).toEqual([false, false]);
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
      _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
      expect(notify).not.toHaveBeenCalled();
    });

    it("copies a file aside when a schedule field is changed in reading", () => {
      const raw = JSON.stringify({
        schemaVersion: 1,
        timers: [timer({ schedule: { kind: "interval", hours: 8, anchorMs: 1.5 } })],
      });
      fs.writeFileSync(storeFile(), raw);
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("recovered");
      expect(backups().map((file) => fs.readFileSync(file, "utf8"))).toEqual([raw]);
    });

    it("leaves a sound current file alone", () => {
      fs.writeFileSync(storeFile(), original());
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [timer()], store: "ok" });
      saveCustomTimer({ name: "Fresh", schedule: daily(0) });
      expect(backups()).toEqual([]);
    });

    it("reports a corrupt file as recovered, an uncopyable one as locked, a fresh start as ok", () => {
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [], store: "ok" });

      _resetCustomTimersForTest();
      fs.writeFileSync(storeFile(), "{not json");
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [], store: "recovered" });

      _resetCustomTimersForTest();
      vi.spyOn(fs, "copyFileSync").mockImplementation(() => {
        throw new Error("copy blocked");
      });
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("locked");
    });

    it("locks writes but still lists the readable timers when a newer file cannot be copied", () => {
      const raw = JSON.stringify({ schemaVersion: 2, timers: [timer()] });
      fs.writeFileSync(storeFile(), raw);
      vi.spyOn(fs, "copyFileSync").mockImplementation(() => {
        throw new Error("copy blocked");
      });
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot()).toEqual({ timers: [timer()], store: "locked" });
      expect(saveCustomTimer({ name: "Fresh", schedule: daily(0) })).toBeNull();
      expect(fs.readFileSync(storeFile(), "utf8")).toBe(raw);
    });

    it("keeps what the parser says about the file out of the log", () => {
      // The parser quotes the start of a text it cannot read in its message.
      fs.writeFileSync(storeFile(), "Secret77 is not json");
      initCustomTimers({ notify, broadcast, reach }, MON_1030_UTC);
      expect(getCustomTimersSnapshot().store).toBe("recovered");
      expect(logged.lines.length).toBeGreaterThan(0);
      expect(logged.lines.join("\n")).not.toContain("Secret77");
    });
  });

  it("rings a rescheduled timer whose ring falls before a ring delivered before the clock went back", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 14, 15, 59, 50));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    const saved = saveCustomTimer({ name: "Dinner", schedule: daily(16 * 60) })![0];
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
    // The clock is set back half an hour, and the timer moved to 15:45.
    _checkForTest(Date.UTC(2026, 11, 14, 15, 30));
    vi.setSystemTime(Date.UTC(2026, 11, 14, 15, 30));
    saveCustomTimer({ ...saved, schedule: daily(15 * 60 + 45) });
    _checkForTest(Date.UTC(2026, 11, 14, 15, 45, 5));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("still suppresses a repeated ring after an edit that left the schedule alone", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 14, 15, 59, 50));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 59, 50));
    const saved = saveCustomTimer({ name: "Dinner", schedule: daily(16 * 60) })![0];
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    _checkForTest(Date.UTC(2026, 11, 14, 15, 30));
    saveCustomTimer({ ...saved, name: "Supper" });
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("rings the first ring inside the corrected interval when a timer was armed while the clock ran ahead", () => {
    vi.useFakeTimers();
    // The clock reads 15:00 when the timer is made, an hour ahead of the real time.
    vi.setSystemTime(Date.UTC(2026, 11, 14, 15, 0));
    initCustomTimers({ notify, broadcast, reach }, Date.UTC(2026, 11, 14, 15, 0));
    saveCustomTimer({ name: "Dinner", schedule: daily(14 * 60 + 30) });
    // The clock is corrected to 14:00; the countdown shows 14:30 as next.
    _checkForTest(Date.UTC(2026, 11, 14, 14, 0));
    _checkForTest(Date.UTC(2026, 11, 14, 14, 29));
    expect(notify).not.toHaveBeenCalled();
    _checkForTest(Date.UTC(2026, 11, 14, 14, 30, 5));
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
