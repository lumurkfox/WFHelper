import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  updater: {
    allowPrerelease: false,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    logger: null as unknown,
    on: vi.fn(),
    checkForUpdates: vi.fn(async (): Promise<unknown> => null),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn(),
  },
  feedConfig: "provider: generic\n",
  releaseProbe: null as (() => void) | null,
}));

vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("electron-updater", () => ({ autoUpdater: state.updater }));
vi.mock("electron-log/main", () => ({}));
vi.mock("node:fs", () => ({
  default: { existsSync: () => true, readFileSync: () => state.feedConfig },
}));
// The feed probe stays pending until a test releases it.
vi.mock("node:https", () => ({
  default: {
    request: (_url: string, _opts: unknown, onResponse: (res: unknown) => void) => ({
      setTimeout: vi.fn(),
      on: vi.fn(),
      destroy: vi.fn(),
      end: () => {
        state.releaseProbe = () =>
          onResponse({
            statusCode: 200,
            resume: () => undefined,
            on: (event: string, handler: () => void) => {
              if (event === "end") handler();
            },
          });
      },
    }),
  },
}));
vi.mock("../../services/appLifecycle", () => ({ markQuitting: vi.fn() }));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const fakeWindow = {
  isDestroyed: () => false,
  webContents: { once: vi.fn(), send: vi.fn() },
} as unknown as import("electron").BrowserWindow;

async function loadUpdater() {
  vi.resetModules();
  (process as { resourcesPath?: string }).resourcesPath = "D:/fixture";
  return import("../../services/autoUpdater");
}

describe("beta updates setting", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.updater.allowPrerelease = false;
    state.feedConfig = "provider: generic\n";
    state.releaseProbe = null;
    state.updater.on.mockClear();
    state.updater.checkForUpdates.mockReset();
    state.updater.checkForUpdates.mockImplementation(async () => null);
    state.updater.downloadUpdate.mockClear();
    state.updater.quitAndInstall.mockClear();
  });

  it("leaves prereleases off by default", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);
    expect(state.updater.allowPrerelease).toBe(false);
  });

  it("applies a saved opt-in at startup without an extra check", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);
    expect(state.updater.allowPrerelease).toBe(true);
    expect(state.updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("re-checks the feed when the player flips the setting", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);

    updater.setBetaUpdatesEnabled(true);
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));
    expect(state.updater.allowPrerelease).toBe(true);

    // Saving other settings resends the same value: no new check.
    updater.setBetaUpdatesEnabled(true);
    await Promise.resolve();
    expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1);

    updater.setBetaUpdatesEnabled(false);
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(2));
    expect(state.updater.allowPrerelease).toBe(false);
  });

  function emit(event: string, payload: unknown) {
    const calls = state.updater.on.mock.calls.filter((call) => call[0] === event);
    const handler = calls[calls.length - 1]?.[1] as (info: unknown) => void;
    handler(payload);
  }

  it("drops a beta from a check that started before betas were turned off", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);

    let finishOldCheck!: () => void;
    state.updater.checkForUpdates.mockImplementationOnce(
      () => new Promise((resolve) => (finishOldCheck = () => resolve(null))),
    );
    const oldCheck = updater.checkForUpdates("manual");
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));

    updater.setBetaUpdatesEnabled(false);
    // The pending check is reused, so no second check starts yet.
    await Promise.resolve();
    expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1);

    emit("update-available", { version: "2.4.0-beta.1" });
    finishOldCheck();
    await oldCheck;

    expect(updater.getUpdateState().status).not.toBe("available");
    expect(updater.getUpdateState().version).not.toBe("2.4.0-beta.1");
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(2));
  });

  it("keeps the result of a check that started under the current setting", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);

    state.updater.checkForUpdates.mockImplementationOnce(async () => {
      emit("update-available", { version: "2.4.0-beta.1" });
      return null;
    });
    await updater.checkForUpdates("manual");

    expect(updater.getUpdateState()).toMatchObject({
      status: "available",
      version: "2.4.0-beta.1",
    });
    expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it("refuses to download an offered prerelease while betas are off", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);
    emit("update-available", { version: "2.4.0-beta.1" });
    expect(updater.getUpdateState().status).toBe("available");

    updater.setBetaUpdatesEnabled(false);
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));
    const result = await updater.downloadUpdate();
    await vi.advanceTimersByTimeAsync(0);

    expect(result.ok).toBe(false);
    // The refusal is a backstop only; it must not start another check.
    expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(state.updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.getUpdateState().status).toBe("not-available");
    expect(updater.getUpdateState().version).toBeNull();
  });

  it("does not offer a prerelease that the feed reports while betas are off", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);

    emit("update-available", { version: "2.4.0-beta.1" });

    expect(updater.getUpdateState().status).toBe("not-available");
    expect(updater.getUpdateState().status).not.toBe("available");
  });

  it("offers a prerelease when betas are on", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);

    emit("update-available", { version: "2.4.0-beta.1" });

    expect(updater.getUpdateState()).toMatchObject({
      status: "available",
      version: "2.4.0-beta.1",
    });
  });

  it("offers a stable update while betas are off", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);

    emit("update-available", { version: "2.4.0" });

    expect(updater.getUpdateState().status).toBe("available");
  });

  it("does not let a delayed check overwrite a finished download", async () => {
    state.feedConfig = "provider: github\nowner: someone\nrepo: app\n";
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);

    const pending = updater.checkForUpdates("manual");
    await vi.waitFor(() => expect(state.releaseProbe).not.toBeNull());

    emit("update-downloaded", { version: "2.4.0" });
    expect(updater.getUpdateState().status).toBe("downloaded");
    state.releaseProbe?.();
    await pending;

    expect(updater.getUpdateState()).toMatchObject({ status: "downloaded", version: "2.4.0" });
    expect(state.updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("still downloads a stable update while betas are off", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);
    emit("update-available", { version: "2.4.0" });

    const result = await updater.downloadUpdate();

    expect(result.ok).toBe(true);
    expect(state.updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  describe("a prerelease that was downloaded before betas were turned off", () => {
    it("is dropped on opt-out and a stable re-check runs", async () => {
      const updater = await loadUpdater();
      updater.setBetaUpdatesEnabled(true);
      updater.initialize(fakeWindow);
      emit("update-downloaded", { version: "2.4.0-beta.1" });
      expect(updater.getUpdateState().status).toBe("downloaded");

      updater.setBetaUpdatesEnabled(false);

      expect(updater.getUpdateState().status).not.toBe("downloaded");
      expect(updater.getUpdateState().version).toBeNull();
      await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));
      expect(updater.installDownloadedUpdate().ok).toBe(false);
    });

    it("is dropped when the download finishes after the opt-out", async () => {
      const updater = await loadUpdater();
      updater.setBetaUpdatesEnabled(true);
      updater.initialize(fakeWindow);
      emit("download-progress", { percent: 40 });
      expect(updater.getUpdateState().status).toBe("downloading");

      updater.setBetaUpdatesEnabled(false);
      // The download is left running and no check starts yet.
      await Promise.resolve();
      expect(updater.getUpdateState().status).toBe("downloading");
      expect(state.updater.checkForUpdates).not.toHaveBeenCalled();

      emit("update-downloaded", { version: "2.4.0-beta.1" });

      expect(updater.getUpdateState().status).toBe("not-available");
      expect(updater.getUpdateState().version).toBeNull();
      await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));
    });

    it("cannot be installed while betas are off", async () => {
      const updater = await loadUpdater();
      updater.setBetaUpdatesEnabled(true);
      updater.initialize(fakeWindow);
      emit("update-downloaded", { version: "2.4.0-beta.1" });
      // Flip the setting through the path that skips the drop (updater not
      // enabled), so only the install guard stands between the user and the beta.
      const { app } = await import("electron");
      (app as { isPackaged: boolean }).isPackaged = false;
      try {
        updater.setBetaUpdatesEnabled(false);
        expect(updater.getUpdateState().status).toBe("downloaded");
      } finally {
        (app as { isPackaged: boolean }).isPackaged = true;
      }

      const result = updater.installDownloadedUpdate();
      await vi.advanceTimersByTimeAsync(300);

      expect(result.ok).toBe(false);
      expect(state.updater.quitAndInstall).not.toHaveBeenCalled();
      expect(updater.getUpdateState().status).not.toBe("installing");
    });

    it("keeps a downloaded stable update on opt-out", async () => {
      const updater = await loadUpdater();
      updater.setBetaUpdatesEnabled(true);
      updater.initialize(fakeWindow);
      emit("update-downloaded", { version: "2.4.0" });

      updater.setBetaUpdatesEnabled(false);
      await Promise.resolve();

      expect(updater.getUpdateState()).toMatchObject({ status: "downloaded", version: "2.4.0" });
      expect(state.updater.checkForUpdates).not.toHaveBeenCalled();
      expect(updater.installDownloadedUpdate().ok).toBe(true);
      await vi.advanceTimersByTimeAsync(300);
      expect(state.updater.quitAndInstall).toHaveBeenCalledTimes(1);
    });
  });
});
