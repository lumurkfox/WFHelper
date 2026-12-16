import fs from "node:fs";
import https from "node:https";
import path from "node:path";

import { app } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateInfo, ProgressInfo, UpdateDownloadedEvent } from "electron-updater";

import { markQuitting } from "./appLifecycle";
import { withScope } from "./logger";
import { normalizeErrorMessage } from "../config/shared/errors";
import { APP_UPDATE_STATUS } from "../config/shared/ipcChannels";

const log = withScope("autoUpdater");

const UPDATE_STATUS_CHANNEL = APP_UPDATE_STATUS;
const UPDATE_FEED_PROBE_TIMEOUT_MS = 5_000;
// Auto-check cadence. These timers only READ the public feed so the UI can
// flag a new version; downloads and installs always require a user click.
const STARTUP_UPDATE_CHECK_DELAY_MS = 8_000;
const PERIODIC_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

let mainWindow: import("electron").BrowserWindow | null = null;
let initialized = false;
let checkPromise: Promise<{ ok: boolean; source: string; state: UpdateState }> | null = null;
let disabledReason: string | null = null;
let startupCheckTimer: ReturnType<typeof setTimeout> | null = null;
let periodicCheckTimer: ReturnType<typeof setInterval> | null = null;
// Opt-in: offer GitHub prereleases (beta builds) as well as stable releases.
let betaUpdatesEnabled = false;
// Bumped when the beta preference changes; a check that started under an older
// value must not publish its result.
let preferenceGeneration = 0;
let activeCheckGeneration = 0;

interface UpdateState {
  status: string;
  timestamp: number;
  message?: string;
  version?: string | null;
  releaseName?: string | null;
  releaseDate?: string | null;
  releaseNotes?: string | null;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

interface UpdateConfig {
  provider?: string;
  owner?: string;
  repo?: string;
  host?: string;
}

interface FeedProbeResult {
  ok: boolean;
  statusCode: number;
}

let updateState: UpdateState = {
  status: "idle",
  timestamp: Date.now(),
};

function emitUpdateState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(UPDATE_STATUS_CHANNEL, updateState);
}

function setUpdateState(status: string, patch: Partial<UpdateState> = {}): void {
  updateState = {
    ...updateState,
    ...patch,
    status,
    timestamp: Date.now(),
  };
  emitUpdateState();
}

function normalizeReleaseNotes(notes: UpdateInfo["releaseNotes"]): string | null {
  if (!notes) return null;
  if (typeof notes === "string") {
    const trimmed = notes.trim();
    return trimmed.length ? trimmed : null;
  }
  // Array<{ version, note }> when fullChangelog is enabled.
  const combined = notes
    .map((entry) => {
      const body = (entry?.note ?? "").trim();
      if (!body) return "";
      return entry?.version ? `## ${entry.version}\n\n${body}` : body;
    })
    .filter(Boolean)
    .join("\n\n");
  return combined.length ? combined : null;
}

// A semver prerelease part ("2.3.0-beta.1"); build metadata ("+x") is ignored.
function isPrereleaseVersion(version: string | null | undefined): boolean {
  return !!version && version.split("+")[0].includes("-");
}

// A prerelease that must not be offered or installed while betas are off.
function isBlockedBeta(version: string | null | undefined): boolean {
  return !betaUpdatesEnabled && isPrereleaseVersion(version);
}

function dropBeta(message: string): void {
  setUpdateState("not-available", {
    version: null,
    releaseName: null,
    releaseDate: null,
    releaseNotes: null,
    message,
  });
}

function isDownloadBusy(): boolean {
  return updateState.status === "downloading" || updateState.status === "downloaded";
}

function isStaleCheckResult(): boolean {
  return checkPromise !== null && activeCheckGeneration !== preferenceGeneration;
}

function toInfoPatch(info: UpdateInfo): Partial<UpdateState> {
  return {
    version: info?.version || null,
    releaseName: info?.releaseName || null,
    releaseDate: info?.releaseDate || null,
    releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
  };
}

// Dev-only update preview: WF_FAKE_UPDATE=1.1.9 [+ WF_FAKE_UPDATE_NOTES=notes.md].
function applyFakeUpdateState(): boolean {
  const version = process.env.WF_FAKE_UPDATE;
  if (!version || app.isPackaged) return false;

  const notesPath = process.env.WF_FAKE_UPDATE_NOTES;
  let releaseNotes: string | null = null;
  if (notesPath) {
    try {
      releaseNotes = fs.readFileSync(notesPath, "utf-8").trim() || null;
    } catch (err) {
      log.warn("Fake update notes unreadable:", normalizeErrorMessage(err, "unknown error"));
    }
  }

  setUpdateState("available", {
    version,
    releaseName: `WFHelper ${version}`,
    releaseDate: new Date().toISOString(),
    releaseNotes,
  });
  return true;
}

function shouldEnableAutoUpdater(): boolean {
  if (process.env.WF_DISABLE_AUTO_UPDATE === "1") return false;
  if (!app.isPackaged) return false;
  const ymlPath = path.join(process.resourcesPath, "app-update.yml");
  return fs.existsSync(ymlPath);
}

function readUpdateConfig(): UpdateConfig | null {
  const ymlPath = path.join(process.resourcesPath, "app-update.yml");
  if (!fs.existsSync(ymlPath)) return null;

  try {
    const raw = fs.readFileSync(ymlPath, "utf-8");
    const config: UpdateConfig = {};
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([A-Za-z0-9_-]+):\s*(.+?)\s*$/.exec(line);
      if (!match) continue;
      const value = match[2].replace(/^['"]|['"]$/g, "");
      if (match[1] === "provider") config.provider = value;
      if (match[1] === "owner") config.owner = value;
      if (match[1] === "repo") config.repo = value;
      if (match[1] === "host") config.host = value;
    }
    return config;
  } catch (err) {
    log.warn("Unable to read update config:", normalizeErrorMessage(err, "unknown error"));
    return null;
  }
}

function getPublicGithubFeedUrl(): string | null {
  const config = readUpdateConfig();
  if (!config || config.provider !== "github" || !config.owner || !config.repo) return null;

  const host = config.host || "github.com";
  if (host !== "github.com") return null;
  return `https://github.com/${config.owner}/${config.repo}/releases.atom`;
}

function probeFeed(url: string): Promise<FeedProbeResult> {
  return new Promise((resolve) => {
    const request = https.request(
      url,
      {
        method: "GET",
        headers: { Accept: "application/atom+xml, application/xml, text/xml, */*" },
      },
      (response) => {
        response.resume();
        const statusCode = response.statusCode ?? 0;
        response.on("end", () => {
          resolve({ ok: statusCode >= 200 && statusCode < 400, statusCode });
        });
      },
    );

    request.setTimeout(UPDATE_FEED_PROBE_TIMEOUT_MS, () => {
      request.destroy();
      resolve({ ok: false, statusCode: 0 });
    });
    request.on("error", () => resolve({ ok: false, statusCode: 0 }));
    request.end();
  });
}

async function ensureUpdateFeedReachable(): Promise<boolean> {
  if (disabledReason) return false;

  const feedUrl = getPublicGithubFeedUrl();
  if (!feedUrl) return true;

  const result = await probeFeed(feedUrl);
  if (result.ok || result.statusCode === 0) return true;

  if (result.statusCode === 401 || result.statusCode === 403 || result.statusCode === 404) {
    disabledReason =
      "Auto-update feed is not publicly accessible. Publish updates from a public repository or configure a public update host.";
    log.warn(`${disabledReason} (${feedUrl} returned ${result.statusCode})`);
    setUpdateState("disabled", { message: disabledReason });
    return false;
  }

  return true;
}

export function initialize(windowRef: import("electron").BrowserWindow): void {
  mainWindow = windowRef;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.once("did-finish-load", emitUpdateState);
  }

  if (initialized) return;
  initialized = true;

  if (applyFakeUpdateState()) {
    log.info(`Faking update ${process.env.WF_FAKE_UPDATE} as available (dev preview)`);
    return;
  }

  if (!shouldEnableAutoUpdater()) {
    setUpdateState("disabled", {
      message: "Auto-update disabled in development mode.",
    });
    log.info("Auto-updater disabled");
    return;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // The setting decides, even on a beta build (electron-updater would
  // otherwise turn prereleases on by itself for a beta version).
  autoUpdater.allowPrerelease = betaUpdatesEnabled;
  autoUpdater.logger = require("electron-log/main");

  autoUpdater.on("checking-for-update", () => {
    log.info("Checking for updates");
    setUpdateState("checking", { message: "Checking for updates..." });
  });

  autoUpdater.on("update-available", (info: UpdateInfo) => {
    if (isStaleCheckResult()) {
      log.info("Discarding update result from a check started before a beta setting change");
      return;
    }
    // A beta published as a normal release can still show up while betas are off.
    if (!betaUpdatesEnabled && isPrereleaseVersion(info?.version)) {
      log.info(`Ignoring prerelease ${info?.version} while beta updates are off`);
      setUpdateState("not-available", {
        ...toInfoPatch(info),
        message: "You are on the latest version.",
      });
      return;
    }
    log.info("Update available:", info?.version);
    setUpdateState("available", {
      ...toInfoPatch(info),
      message: `Update ${info?.version || ""} available. Download when ready.`.trim(),
    });
  });

  autoUpdater.on("update-not-available", (info: UpdateInfo) => {
    if (isStaleCheckResult()) return;
    log.info("No updates available");
    setUpdateState("not-available", {
      ...toInfoPatch(info),
      message: "You are on the latest version.",
    });
  });

  autoUpdater.on("download-progress", (progress: ProgressInfo) => {
    setUpdateState("downloading", {
      percent: typeof progress?.percent === "number" ? progress.percent : 0,
      bytesPerSecond: progress?.bytesPerSecond || 0,
      transferred: progress?.transferred || 0,
      total: progress?.total || 0,
      message: "Downloading update...",
    });
  });

  autoUpdater.on("update-downloaded", (info: UpdateDownloadedEvent) => {
    // Betas were turned off during the download: don't offer the install.
    if (isBlockedBeta(info?.version)) {
      log.info(`Dropping downloaded prerelease ${info?.version}; beta updates are off`);
      dropBeta("You are on the latest version.");
      void checkForUpdates("settings");
      return;
    }
    log.info("Update downloaded:", info?.version);
    setUpdateState("downloaded", {
      ...toInfoPatch(info),
      message: `Update ${info?.version || ""} downloaded. Restart to install.`.trim(),
    });
  });

  autoUpdater.on("error", (err: Error) => {
    const message = normalizeErrorMessage(err, "Unknown updater error");
    log.error("Updater error:", message);
    setUpdateState("error", { message });
  });

  scheduleAutoChecks();
}

// Follows the "Beta updates" setting; safe before initialize(). A change re-checks
// the feed so the status bar shows or drops a beta at once. Turning it off never
// downgrades an installed beta: it stays until a newer stable release ships.
export function setBetaUpdatesEnabled(enabled: boolean): void {
  const changed = enabled !== betaUpdatesEnabled;
  betaUpdatesEnabled = enabled;
  if (changed) preferenceGeneration += 1;
  if (!changed || !initialized || !shouldEnableAutoUpdater()) return;

  autoUpdater.allowPrerelease = enabled;
  log.info(`Beta updates ${enabled ? "enabled" : "disabled"}`);
  // A finished download is only kept if it is stable. A beta still downloading
  // is dropped when it completes (update-downloaded handler).
  if (updateState.status === "downloaded" && isBlockedBeta(updateState.version)) {
    log.info(`Dropping downloaded prerelease ${updateState.version}; beta updates are off`);
    dropBeta("You are on the latest version.");
  }
  // Don't interrupt an in-flight download or a ready-to-install update.
  if (isDownloadBusy()) return;
  // A pending check is reused (here and in electron-updater); its result is
  // discarded as stale and a fresh check runs once it settles.
  void checkForUpdates("settings");
}

// Read-only auto-checks so the UI can surface updates without a manual click.
// Never triggers a download or install - those stay user-driven.
function scheduleAutoChecks(): void {
  if (startupCheckTimer || periodicCheckTimer) return;

  startupCheckTimer = setTimeout(() => {
    startupCheckTimer = null;
    void checkForUpdates("startup");
  }, STARTUP_UPDATE_CHECK_DELAY_MS);
  startupCheckTimer.unref?.();

  periodicCheckTimer = setInterval(() => {
    // Don't interrupt an in-flight download or a ready-to-install update.
    if (updateState.status === "downloading" || updateState.status === "downloaded") return;
    void checkForUpdates("periodic");
  }, PERIODIC_UPDATE_CHECK_INTERVAL_MS);
  periodicCheckTimer.unref?.();
}

export async function checkForUpdates(
  source: string = "manual",
): Promise<{ ok: boolean; source?: string; message?: string; state: UpdateState }> {
  if (!initialized) {
    return { ok: false, message: "Auto-updater not initialized.", state: updateState };
  }
  if (!shouldEnableAutoUpdater()) {
    return { ok: false, message: "Auto-updater disabled.", state: updateState };
  }
  if (!(await ensureUpdateFeedReachable())) {
    return {
      ok: false,
      source,
      message: disabledReason || "Auto-updater disabled.",
      state: updateState,
    };
  }
  if (checkPromise) {
    return checkPromise;
  }

  // A download may have started and finished while the probe was pending; the
  // library check would overwrite "downloaded" with "checking".
  if (isDownloadBusy()) {
    return { ok: true, source, state: updateState };
  }

  const generation = preferenceGeneration;
  activeCheckGeneration = generation;
  checkPromise = (async () => {
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true, source, state: updateState };
    } catch (err) {
      const message = normalizeErrorMessage(err, "Unknown updater error");
      setUpdateState("error", { message });
      return { ok: false, source, message, state: updateState };
    } finally {
      checkPromise = null;
      if (generation !== preferenceGeneration && !isDownloadBusy()) {
        void checkForUpdates("settings");
      }
    }
  })();

  return checkPromise;
}

export function getUpdateState(): UpdateState {
  return { ...updateState };
}

export async function downloadUpdate(): Promise<{
  ok: boolean;
  message?: string;
  state: UpdateState;
}> {
  if (!initialized) {
    return { ok: false, message: "Auto-updater not initialized.", state: updateState };
  }
  if (!shouldEnableAutoUpdater()) {
    return { ok: false, message: "Auto-updater disabled.", state: updateState };
  }
  if (updateState.status === "downloading") {
    return { ok: true, state: updateState };
  }
  if (updateState.status !== "available") {
    return { ok: false, message: "No update available to download.", state: updateState };
  }
  if (isBlockedBeta(updateState.version)) {
    const message = "Beta updates are off; that beta is no longer offered.";
    log.info(`Refusing prerelease download ${updateState.version} while beta updates are off`);
    dropBeta(message);
    return { ok: false, message, state: updateState };
  }

  try {
    setUpdateState("downloading", { percent: 0, message: "Downloading update..." });
    await autoUpdater.downloadUpdate();
    return { ok: true, state: updateState };
  } catch (err) {
    const message = normalizeErrorMessage(err, "Unknown updater error");
    setUpdateState("error", { message });
    return { ok: false, message, state: updateState };
  }
}

export function installDownloadedUpdate(): { ok: boolean; message?: string } {
  if (updateState.status !== "downloaded") {
    return { ok: false, message: "No downloaded update is ready to install." };
  }
  if (isBlockedBeta(updateState.version)) {
    const message = "Beta updates are off; that beta is no longer offered.";
    log.info(`Refusing prerelease install ${updateState.version} while beta updates are off`);
    dropBeta(message);
    return { ok: false, message };
  }

  setUpdateState("installing", {
    message: "Restarting to install update...",
  });

  setTimeout(() => {
    // isSilent=true: run the NSIS installer with /S so updates don't re-open
    // the full install wizard.
    // Marked first, or tray mode would hide the window instead of closing it
    // and the installer would wait forever for a locked app to exit.
    markQuitting();
    autoUpdater.quitAndInstall(true, true);
  }, 250);

  return { ok: true };
}
