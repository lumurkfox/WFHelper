import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tmpDir: string;

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("../../services/userDataPath", () => ({
  userDataPath: (file: string) => path.join(tmpDir, file),
}));

// Mirror WFM: it echoes back the deadline it derived from `duration`.
const setStatus = vi.fn(async (status: string, duration: number | null) => ({
  status,
  statusUntil: duration ? new Date(Date.now() + duration * 1000).toISOString() : null,
}));
const getToken = vi.fn(() => "token" as string | null);
const getPublicStatus = vi.fn(async () => null as string | null);

vi.mock("../../services/wfmSession", () => ({
  setStatus: (status: string, duration: number | null) => setStatus(status, duration),
  getToken: () => getToken(),
  getPublicStatus: () => getPublicStatus(),
}));

type Presence = typeof import("../../services/wfmPresence");

async function freshPresence(): Promise<Presence> {
  vi.resetModules();
  setStatus.mockClear();
  getToken.mockReturnValue("token");
  return import("../../services/wfmPresence");
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfm-presence-"));
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("wfmPresence hold duration", () => {
  it("asks WFM to expire the status instead of running the clock locally", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 30 });

    await presence.setManualStatus("online");

    expect(setStatus).toHaveBeenCalledWith("online", 1800);
    expect(presence.getState().expiresAt).toBe(Date.now() + 1800_000);
  });

  it("sends no duration for invisible or a zero hold", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 30 });

    await presence.setManualStatus("invisible");
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
    expect(presence.getState().expiresAt).toBeNull();

    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await presence.setManualStatus("online");
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState().expiresAt).toBeNull();
  });

  it("re-sends the status when the duration changes, as the site does", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 30 });
    await presence.setManualStatus("online");

    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 60 });
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", 3600);
    expect(presence.getState().expiresAt).toBe(Date.now() + 3600_000);
  });

  it("settles to invisible locally once the deadline passes", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 30 });
    await presence.setManualStatus("online");
    setStatus.mockClear();

    await vi.advanceTimersByTimeAsync(1800_000);
    expect(presence.getState()).toMatchObject({ status: "invisible", expiresAt: null });
    // WFM already dropped it - we must not send a redundant set.
    expect(setStatus).not.toHaveBeenCalled();
  });
});

describe("wfmPresence server pushes", () => {
  it("adopts the status and deadline WFM announces", async () => {
    const presence = await freshPresence();
    const until = new Date(Date.now() + 600_000).toISOString();

    presence.applyServerStatus({ status: "ingame", statusUntil: until });

    expect(presence.getState()).toMatchObject({
      status: "ingame",
      expiresAt: Date.parse(until),
    });
  });

  it("ignores payloads that carry no usable status", async () => {
    const presence = await freshPresence();
    presence.applyServerStatus({ status: "offline" });
    presence.applyServerStatus(null);

    expect(presence.getState().status).toBeNull();
  });
});

describe("wfmPresence status changed elsewhere", () => {
  it("puts back the status the website set during an away hold", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    presence.syncIdle(0);

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);

    // The user picked a status on warframe.market while the hold was running.
    presence.applyServerStatus({ status: "ingame" });

    presence.syncIdle(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
  });

  it("keeps the restore target when the push is only our own echo", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    presence.syncIdle(0);

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    presence.applyServerStatus({ status: "invisible" });

    presence.syncIdle(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
  });
});

describe("wfmPresence auto in-game", () => {
  it("sets ingame on game launch and restores the previous status on exit", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.setManualStatus("online");

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
    expect(presence.getState()).toMatchObject({ status: "ingame", autoActive: true });

    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState()).toMatchObject({ status: "online", autoActive: false });
  });

  it("stays put while the toggle is off", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await presence.setManualStatus("invisible");
    setStatus.mockClear();

    await presence.syncGameRunning(true);
    expect(setStatus).not.toHaveBeenCalled();
    expect(presence.getState().status).toBe("invisible");
  });

  it("restores the status when the toggle is switched off mid-game", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.setManualStatus("online");
    await presence.syncGameRunning(true);

    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState()).toMatchObject({ status: "online", autoActive: false });
  });

  it("holds the auto status open-ended, then re-applies the hold on game exit", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 30 });
    await presence.setManualStatus("online");

    await presence.syncGameRunning(true);
    // The game running is the bound, so it must not expire mid-session.
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
    expect(presence.getState().expiresAt).toBeNull();

    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("online", 1800);
    expect(presence.getState().expiresAt).toBe(Date.now() + 1800_000);
  });

  it("hides rather than guessing when the pre-launch status is unknown", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);

    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("does not restore the stale ingame a previous run left behind", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    // A crashed run's auto push never expires, so the profile still says ingame.
    presence.applyServerStatus({ status: "ingame" });

    await presence.syncGameRunning(true);
    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("does nothing while logged out", async () => {
    const presence = await freshPresence();
    getToken.mockReturnValue(null);
    setStatus.mockClear();

    await presence.syncGameRunning(true);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("keeps the override alive when the restore push fails, and retries it", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.setManualStatus("online");
    await presence.syncGameRunning(true);

    setStatus.mockRejectedValueOnce(new Error("wfm unreachable"));
    await presence.syncGameRunning(false);
    // A dropped restore must not strand the account on ingame with nothing to put back.
    expect(presence.getState()).toMatchObject({ status: "ingame", autoActive: true });

    // The polls only call in on an edge, so the retry has to be self-scheduled.
    await vi.advanceTimersByTimeAsync(59_000);
    expect(presence.getState()).toMatchObject({ status: "ingame", autoActive: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState()).toMatchObject({ status: "online", autoActive: false });
  });
});

const AWAY_IDLE = { autoIngameEnabled: false, holdMinutes: 0, awayIdleEnabled: true };
const AWAY_CLOSED = { autoIngameEnabled: false, holdMinutes: 0, awayWhenClosedEnabled: true };

describe("wfmPresence away while idle", () => {
  it("hides on the idle edge and puts the status back on activity", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    // The manual pick disarms the rule; the first idle edge arms it again.
    presence.syncIdle(0);

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
    expect(presence.getState()).toMatchObject({ status: "invisible", awayActive: true });

    presence.syncIdle(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState()).toMatchObject({ status: "online", awayActive: false });
  });

  it("waits for the configured delay and clamps it to 1-60 minutes", async () => {
    const presence = await freshPresence();
    presence.setOptions({ ...AWAY_IDLE, awayIdleMinutes: 999 });
    await presence.setManualStatus("online");
    presence.syncIdle(0);
    setStatus.mockClear();

    presence.syncIdle(59 * 60);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).not.toHaveBeenCalled();

    presence.syncIdle(60 * 60);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("leaves a manual invisible alone", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("invisible");
    presence.syncIdle(0);
    setStatus.mockClear();

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).not.toHaveBeenCalled();
    expect(presence.getState().awayActive).toBe(false);
  });

  it("still applies while the game runs with auto in-game off", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    await presence.syncGameRunning(true);

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("hides during a run with auto in-game on, and returns to ingame on activity", async () => {
    const presence = await freshPresence();
    presence.setOptions({ ...AWAY_IDLE, autoIngameEnabled: true });
    await presence.setManualStatus("online");
    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);

    presence.syncIdle(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);

    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
  });

  it("re-arms only on the next idle edge after a manual pick", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);

    // Picking a status while still idle must not be overridden right back.
    await presence.setManualStatus("online");
    setStatus.mockClear();
    presence.syncIdle(700);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).not.toHaveBeenCalled();

    presence.syncIdle(0);
    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("releases the hold when the switch is turned off", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    presence.syncIdle(0);
    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);

    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState().awayActive).toBe(false);
  });

  it("only samples idle time while the idle rule is on", async () => {
    const presence = await freshPresence();
    expect(presence.needsIdlePolling()).toBe(false);
    presence.setOptions(AWAY_IDLE);
    expect(presence.needsIdlePolling()).toBe(true);
  });
});

describe("wfmPresence away while Warframe is closed", () => {
  it("hides on game exit and hands over to auto in-game on the next launch", async () => {
    const presence = await freshPresence();
    presence.setOptions({ ...AWAY_CLOSED, autoIngameEnabled: true });
    await presence.setManualStatus("online");

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);

    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
    expect(presence.getState()).toMatchObject({ awayActive: true, autoActive: false });

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
    expect(presence.getState()).toMatchObject({ awayActive: false, autoActive: true });

    // The status the away hold carried through survives to the final restore.
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
  });

  it("restores the replaced status on launch when auto in-game is off", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_CLOSED);
    await presence.setManualStatus("online");
    // Arm the rule on a game-state edge, the way the status poll does.
    await presence.syncGameRunning(true);
    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState()).toMatchObject({ status: "online", awayActive: false });
  });

  it("leaves the game-exit restore alone while the switch is off", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.setManualStatus("online");

    await presence.syncGameRunning(true);
    await presence.syncGameRunning(false);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(presence.getState().awayActive).toBe(false);
  });

  it("drops the hold when the user picks a status by hand", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_CLOSED);
    await presence.setManualStatus("online");
    await presence.syncGameRunning(true);
    await presence.syncGameRunning(false);
    expect(presence.getState().awayActive).toBe(true);

    await presence.setManualStatus("online");
    expect(presence.getState().awayActive).toBe(false);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
  });
});

describe("wfmPresence away across restarts", () => {
  it("reclaims an away invisible a previous run left and restores it", async () => {
    const first = await freshPresence();
    first.setOptions(AWAY_IDLE);
    await first.setManualStatus("online");
    first.syncIdle(0);
    first.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);

    // The app quits while away; the account stays invisible until the next run.
    const next = await freshPresence();
    getPublicStatus.mockResolvedValueOnce("invisible");
    next.setOptions(AWAY_IDLE);
    await next.refreshFromServer();
    expect(next.getState().awayActive).toBe(true);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(setStatus).toHaveBeenLastCalledWith("online", null);
    expect(next.getState()).toMatchObject({ status: "online", awayActive: false });
  });

  it("still reclaims an auto flag written before away was persisted", async () => {
    fs.writeFileSync(path.join(tmpDir, "wfm-presence.json"), JSON.stringify({ autoActive: true }));
    const presence = await freshPresence();
    getPublicStatus.mockResolvedValueOnce("ingame");
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.refreshFromServer();
    expect(presence.getState().autoActive).toBe(true);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });

  it("leaves a hand-picked invisible alone on the next run", async () => {
    const presence = await freshPresence();
    getPublicStatus.mockResolvedValueOnce("invisible");
    presence.setOptions(AWAY_IDLE);
    await presence.refreshFromServer();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(presence.getState().awayActive).toBe(false);
    expect(setStatus).not.toHaveBeenCalled();
  });
});

describe("wfmPresence push retry", () => {
  it("retries an auto push WFM refused, instead of waiting for the next edge", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("socket closed"));

    await presence.syncGameRunning(true);
    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
    expect(presence.getState().autoActive).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(presence.getState().autoActive).toBe(true);
  });

  it("retries an away push WFM refused", async () => {
    const presence = await freshPresence();
    presence.setOptions(AWAY_IDLE);
    await presence.setManualStatus("online");
    presence.syncIdle(0);
    setStatus.mockRejectedValueOnce(new Error("socket closed"));

    presence.syncIdle(600);
    await vi.advanceTimersByTimeAsync(0);
    expect(presence.getState().awayActive).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(presence.getState().awayActive).toBe(true);
    expect(setStatus).toHaveBeenLastCalledWith("invisible", null);
  });
});

describe("wfmPresence manual pick after a failed automatic push", () => {
  it("cancels the pending retry so ingame never replaces the pick", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("socket closed"));
    await presence.syncGameRunning(true);

    await presence.setManualStatus("online");
    setStatus.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(setStatus).not.toHaveBeenCalled();
    expect(presence.getState()).toMatchObject({ status: "online", autoActive: false });
  });

  it("ignores an automatic push that fails after the pick was made", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    let failAuto: (err: Error) => void = () => {};
    setStatus.mockImplementationOnce(() => new Promise((_resolve, reject) => (failAuto = reject)));
    const autoPush = presence.syncGameRunning(true);
    await vi.advanceTimersByTimeAsync(0);

    const pick = presence.setManualStatus("online");
    failAuto(new Error("WFM WebSocket timeout"));
    await autoPush;
    await pick;
    setStatus.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(setStatus).not.toHaveBeenCalled();
    expect(presence.getState()).toMatchObject({
      status: "online",
      autoActive: false,
      pushError: null,
    });
  });

  it("sends the pick only after an automatic push in flight settles, so the pick wins", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    let finishAuto: (value: { status: string; statusUntil: null }) => void = () => {};
    setStatus.mockImplementationOnce(() => new Promise((resolve) => (finishAuto = resolve)));
    const autoPush = presence.syncGameRunning(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenCalledTimes(1);

    const pick = presence.setManualStatus("online");
    await vi.advanceTimersByTimeAsync(0);
    // The automatic push has not settled, so the pick has not been sent.
    expect(setStatus).toHaveBeenCalledTimes(1);

    finishAuto({ status: "ingame", statusUntil: null });
    await autoPush;
    await pick;
    setStatus.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);

    // The pick reached the server last, so it is what the account holds.
    // It owns the override: no auto flag, no restore, no retry.
    expect(setStatus).not.toHaveBeenCalled();
    expect(presence.getState()).toMatchObject({
      status: "online",
      autoActive: false,
      pushError: null,
    });
  });

  it("orders the pick after an in-flight push and never sends a queued automatic push", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    let finishFirst: (value: { status: string; statusUntil: null }) => void = () => {};
    setStatus.mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)));
    const inFlight = presence.syncGameRunning(true);
    // A second automatic push (game closed -> restore) queues behind the first.
    const queued = presence.syncGameRunning(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(setStatus).toHaveBeenCalledTimes(1);

    const pick = presence.setManualStatus("online");
    finishFirst({ status: "ingame", statusUntil: null });
    await Promise.all([inFlight, queued, pick]);
    await vi.advanceTimersByTimeAsync(120_000);

    expect(setStatus.mock.calls.map((call) => call[0])).toEqual(["ingame", "online"]);
    expect(presence.getState()).toMatchObject({ status: "online", autoActive: false });
  });

  it("keeps the confirmed automatic status when the pick that superseded it fails", async () => {
    const presence = await freshPresence();
    const onChange = vi.fn();
    presence.configure({ onChange });
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    let finishAuto: (value: { status: string; statusUntil: null }) => void = () => {};
    setStatus.mockImplementationOnce(() => new Promise((resolve) => (finishAuto = resolve)));
    const autoPush = presence.syncGameRunning(true);
    await vi.advanceTimersByTimeAsync(0);

    setStatus.mockRejectedValueOnce(new Error("socket closed"));
    const pick = presence.setManualStatus("online");
    const pickFailed = expect(pick).rejects.toThrow("socket closed");
    expect(presence.getState().status).toBeNull();

    finishAuto({ status: "ingame", statusUntil: null });
    await autoPush;
    await pickFailed;
    setStatus.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(presence.getState()).toMatchObject({ status: "ingame", autoActive: false });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ingame" }));
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("still lets a settings toggle apply the rules after a manual pick", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    await presence.syncGameRunning(true);
    await presence.setManualStatus("online");

    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await vi.advanceTimersByTimeAsync(0);

    expect(setStatus).toHaveBeenLastCalledWith("ingame", null);
    expect(presence.getState().autoActive).toBe(true);
  });
});

describe("wfmPresence manual push failure", () => {
  it("reports the underlying reason instead of claiming a missing login", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: false, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("WFM WebSocket timeout"));

    await expect(presence.setManualStatus("online")).rejects.toThrow(
      "Couldn't update your warframe.market status: WFM WebSocket timeout",
    );
    expect(presence.getState().status).toBeNull();
    expect(presence.getState().pushError).toBeNull();
  });

  it("keeps the login message when there is no session", async () => {
    const presence = await freshPresence();
    getToken.mockReturnValue(null);

    await expect(presence.setManualStatus("online")).rejects.toThrow(
      "Not logged in to Warframe.market.",
    );
  });

  it("does not claim the pick, or a stale override, in the emitted state", async () => {
    const presence = await freshPresence();
    const onChange = vi.fn();
    presence.configure({ onChange });
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    await presence.syncGameRunning(true);
    setStatus.mockRejectedValueOnce(new Error("403"));

    await expect(presence.setManualStatus("online")).rejects.toThrow("403");

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "ingame", autoActive: false }),
    );
  });
});

describe("wfmPresence pushError", () => {
  it("is set and emitted when an automatic push fails, and cleared when a retry lands", async () => {
    const presence = await freshPresence();
    const onChange = vi.fn();
    presence.configure({ onChange });
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("Cloudflare challenge (403)"));

    await presence.syncGameRunning(true);
    expect(presence.getState().pushError).toBe("Cloudflare challenge (403)");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ pushError: "Cloudflare challenge (403)" }),
    );

    await vi.advanceTimersByTimeAsync(60_000);
    expect(presence.getState()).toMatchObject({ autoActive: true, pushError: null });
  });

  it("is cleared when a manual pick fails after a failed automatic push", async () => {
    const presence = await freshPresence();
    const onChange = vi.fn();
    presence.configure({ onChange });
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("socket closed"));
    await presence.syncGameRunning(true);
    expect(presence.getState().pushError).toBe("socket closed");

    setStatus.mockRejectedValueOnce(new Error("still refused"));
    await expect(presence.setManualStatus("online")).rejects.toThrow("still refused");

    // The retry the warning promised was cancelled by the pick.
    expect(presence.getState().pushError).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ pushError: null }));
    setStatus.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("is cleared by a successful manual pick", async () => {
    const presence = await freshPresence();
    presence.setOptions({ autoIngameEnabled: true, holdMinutes: 0 });
    setStatus.mockRejectedValueOnce(new Error("socket closed"));
    await presence.syncGameRunning(true);
    expect(presence.getState().pushError).toBe("socket closed");

    await presence.setManualStatus("online");

    expect(presence.getState().pushError).toBeNull();
  });
});

it("keeps a distant server deadline across the timer limit", async () => {
  const presence = await freshPresence();
  const deadline = Date.now() + 2_147_483_647 + 1000;
  presence.applyServerStatus({ status: "ingame", statusUntil: new Date(deadline).toISOString() });
  await vi.advanceTimersByTimeAsync(2_147_483_647);
  expect(presence.getState().expiresAt).toBe(deadline);
  await vi.advanceTimersByTimeAsync(1000);
  expect(presence.getState().expiresAt).toBeNull();
});
