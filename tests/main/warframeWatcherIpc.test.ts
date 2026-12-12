import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  status: vi.fn(() => ({ running: true })),
  restart: vi.fn(async () => undefined),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) =>
      h.handlers.set(channel, handler),
  },
}));
vi.mock("../../services/warframeLifecycle", () => ({
  getWarframeWatcherStatus: h.status,
  restartWarframeWatcher: h.restart,
}));

import ctx from "../../ipc/context";
import { register } from "../../ipc/warframeWatcherIpc";
import { WARFRAME_WATCHER_RESTART, WARFRAME_WATCHER_STATUS } from "../../config/shared/ipcChannels";
import { makeEvent, makeWindowStub } from "./senderGuardHelpers";

const MAIN_URL = "file:///D:/app/renderer/dist/index.html";
const originalMainWindow = ctx.mainWindow;

beforeEach(() => {
  h.handlers.clear();
  h.status.mockClear();
  h.restart.mockClear();
  ctx.mainWindow = makeWindowStub(11);
  register();
});

afterEach(() => {
  ctx.mainWindow = originalMainWindow;
});

describe("Warframe watcher IPC", () => {
  it("exposes exactly a status read and a restart", () => {
    expect([...h.handlers.keys()].sort()).toEqual(
      [WARFRAME_WATCHER_RESTART, WARFRAME_WATCHER_STATUS].sort(),
    );
  });

  it("answers the main window", async () => {
    const event = makeEvent(11, MAIN_URL);
    await expect(h.handlers.get(WARFRAME_WATCHER_STATUS)!(event)).resolves.toEqual({
      running: true,
    });
    await h.handlers.get(WARFRAME_WATCHER_RESTART)!(event);
    expect(h.restart).toHaveBeenCalledOnce();
  });

  it("passes no renderer input on to the restart", async () => {
    await h.handlers.get(WARFRAME_WATCHER_RESTART)!(makeEvent(11, MAIN_URL), "C:\\evil.exe");
    expect(h.restart).toHaveBeenCalledWith();
  });

  it.each([WARFRAME_WATCHER_STATUS, WARFRAME_WATCHER_RESTART])(
    "refuses %s from any other sender",
    async (channel) => {
      const handler = h.handlers.get(channel)!;
      await expect(handler(makeEvent(99, MAIN_URL))).rejects.toThrow();
      await expect(
        handler(makeEvent(11, "file:///D:/app/renderer/overlay.html")),
      ).rejects.toThrow();
      await expect(handler(makeEvent(11, "https://example.com/"))).rejects.toThrow();
      expect(h.status).not.toHaveBeenCalled();
      expect(h.restart).not.toHaveBeenCalled();
    },
  );

  it("hands a refused restart back to the renderer", async () => {
    h.restart.mockRejectedValueOnce(new Error("Warframe automatic launch is turned off"));
    await expect(
      h.handlers.get(WARFRAME_WATCHER_RESTART)!(makeEvent(11, MAIN_URL)),
    ).rejects.toThrow("turned off");
  });
});
