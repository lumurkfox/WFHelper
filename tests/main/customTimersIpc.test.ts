import { beforeEach, describe, expect, it, vi } from "vitest";

interface TimerDeps {
  notify: (title: string, body: string) => void;
  broadcast: (timers: unknown[]) => void;
  reach: () => string;
}

const h = vi.hoisted(() => ({
  deps: null as TimerDeps | null,
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  nativeSends: [] as Array<{ title: string; body: string; kind: string; options?: unknown }>,
  dispatched: [] as Array<{ source: string; title: string; body: string }>,
  broadcasts: [] as Array<{ channel: string; payload: unknown }>,
  nativeRoute: true,
  reachFor: [] as Array<{ source: string; nativeSupported: boolean }>,
  nativeSupported: true,
  saveArgs: [] as unknown[][],
  testResult: "sent",
}));

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }),
}));

vi.mock("../../ipc/ipcSecurity", () => ({
  assertMainRendererSender: () => {},
  handleAuthorized: (channel: string, _assert: unknown, fn: (...args: unknown[]) => unknown) => {
    h.handlers.set(channel, fn);
  },
}));

vi.mock("../../ipc/popoutIpc", () => ({
  broadcastToRenderers: (channel: string, payload: unknown) => {
    h.broadcasts.push({ channel, payload });
  },
}));

vi.mock("../../ipc/worldStateIpc", () => ({
  canSendNotifications: () => h.nativeSupported,
  sendDesktopNotificationRaw: (title: string, body: string, kind: string, options?: unknown) => {
    h.nativeSends.push({ title, body, kind, options });
  },
}));

vi.mock("../../services/customTimers", () => ({
  initCustomTimers: (deps: TimerDeps) => {
    h.deps = deps;
  },
  shutdownCustomTimers: () => {},
  getCustomTimers: () => [],
  getCustomTimersSnapshot: () => ({ timers: [], store: "recovered" }),
  saveCustomTimer: (draft: unknown, base?: unknown) => {
    h.saveArgs.push([draft, base]);
    return draft ? [draft] : null;
  },
  setCustomTimerEnabled: () => null,
  deleteCustomTimer: () => null,
  testCustomTimer: () => h.testResult,
}));

vi.mock("../../services/notificationChannels", () => ({
  dispatch: (payload: { source: string; title: string; body: string }, native?: () => void) => {
    h.dispatched.push(payload);
    if (h.nativeRoute) native?.();
  },
  dispatchReach: (source: string, nativeSupported: boolean) => {
    h.reachFor.push({ source, nativeSupported });
    return "gameGated";
  },
}));

import { register } from "../../ipc/customTimersIpc";
import {
  CUSTOM_TIMERS_GET,
  CUSTOM_TIMERS_SAVE,
  CUSTOM_TIMERS_TEST,
  CUSTOM_TIMERS_UPDATED,
} from "../../config/shared/ipcChannels";

describe("custom timers IPC", () => {
  beforeEach(() => {
    h.deps = null;
    h.handlers.clear();
    h.nativeSends.length = 0;
    h.dispatched.length = 0;
    h.broadcasts.length = 0;
    h.nativeRoute = true;
    h.reachFor.length = 0;
    h.saveArgs.length = 0;
    h.nativeSupported = true;
    h.testResult = "sent";
    register();
  });

  it("routes a ring through the customTimers source and logs it as a world entry", () => {
    h.deps!.notify("Loid Voca", "Spend it");
    expect(h.dispatched).toEqual([
      { source: "customTimers", title: "Loid Voca", body: "Spend it" },
    ]);
    expect(h.nativeSends).toMatchObject([{ title: "Loid Voca", body: "Spend it", kind: "world" }]);
  });

  it("keeps the player's text out of the desktop notification log", () => {
    h.deps!.notify("Loid Voca", "Spend it");
    expect(h.nativeSends[0].options).toEqual({ withholdText: true });
  });

  it("asks the channel layer whether the customTimers route would deliver", () => {
    expect(h.deps!.reach()).toBe("gameGated");
    expect(h.reachFor).toEqual([{ source: "customTimers", nativeSupported: true }]);
  });

  it("tells the channel layer whether this system can show a desktop notification", () => {
    h.nativeSupported = false;
    h.deps!.reach();
    expect(h.reachFor).toEqual([{ source: "customTimers", nativeSupported: false }]);
  });

  it("hands the renderer the list together with how the file fared", () => {
    expect(h.handlers.get(CUSTOM_TIMERS_GET)!({})).toEqual({ timers: [], store: "recovered" });
  });

  it("hands a test's outcome back to the renderer as it is", () => {
    const test = h.handlers.get(CUSTOM_TIMERS_TEST)!;
    expect(test({}, "abcd1234")).toBe("sent");
    h.testResult = "notRouted";
    expect(test({}, "abcd1234")).toBe("notRouted");
  });

  it("leaves the desktop toast to the route", () => {
    h.nativeRoute = false;
    h.deps!.notify("Loid Voca", "Spend it");
    expect(h.dispatched).toHaveLength(1);
    expect(h.nativeSends).toEqual([]);
  });

  it("broadcasts the saved list to every window", () => {
    h.deps!.broadcast([{ id: "abcd1234" }]);
    expect(h.broadcasts).toEqual([
      { channel: CUSTOM_TIMERS_UPDATED, payload: [{ id: "abcd1234" }] },
    ]);
  });

  it("hands the renderer's draft to the service", () => {
    const save = h.handlers.get(CUSTOM_TIMERS_SAVE)!;
    expect(save({}, { name: "x" })).toEqual([{ name: "x" }]);
    expect(h.saveArgs).toEqual([[{ name: "x" }, undefined]]);
  });

  it("hands the copy the editor was opened from to the service as well", () => {
    const save = h.handlers.get(CUSTOM_TIMERS_SAVE)!;
    save({}, { name: "x" }, { name: "y" });
    expect(h.saveArgs).toEqual([[{ name: "x" }, { name: "y" }]]);
  });
});
