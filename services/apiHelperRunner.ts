import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import type { HelperRunReason, HelperStatus } from "../config/shared/apiHelperTypes";
import { recommendScanProfile, type PcSpecs } from "../config/shared/scanProfile";
import { readGameAuthz } from "./gameMemoryAuthz";
import { gameMemoryDisabled, readGameAuthzWin } from "./gameMemoryWin";
import * as codexProfile from "./codexProfile";
import { resolveEeLogPath } from "./eeLogPath";
import { withScope } from "./logger";
import { userDataPath } from "./userDataPath";
import { refreshLiveVendors } from "./vendorLive";
import { getWarframeProcessState, isWarframeRunningCached } from "./warframeStatus";

const log = withScope("apiHelperRunner");

const IS_WINDOWS = process.platform === "win32";
const DEFAULT_POLL_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
// Runs that failed before reaching DE's API (game closed, elevated, or not
// logged in) never consumed the cooldown, so they may retry much sooner.
const LOCAL_FAILURE_RETRY_MS = 90 * 1000;
// A not-logged-in miss scanned the whole game, and on a PC where EE.log cannot
// confirm the login it repeats all session. Back off; EE.log's login line still
// retries at once (runAfterGameLogin).
const NOT_LOGGED_IN_RETRY_MS = [90_000, 180_000, 360_000, 600_000] as const;
const NETWORK_TIMEOUT_MS = 30_000;
// Real inventories are already ~0.9 MiB and only grow; keep this well above them.
const MAX_INVENTORY_RESPONSE_BYTES = 16 * 1024 * 1024;
let _pollTimer: ReturnType<typeof setTimeout> | null = null;
let _startupTimer: ReturnType<typeof setTimeout> | null = null;
let _loginRetryTimer: ReturnType<typeof setTimeout> | null = null;
let _pollingActive = false;
let pollSession = 0;
let generation = 0;
let _running = false;
let _inFlight: Promise<boolean> | null = null;
let _lastRunAt: number | null = null;
let _lastRunOk: boolean | null = null;
let _lastRunReason: HelperRunReason | null = null;
let _runAndNotify: (() => void) | null = null;
let _waitingForGame = false;
/** Not-logged-in runs in a row; sets how long the next retry waits. */
let _notLoggedInStreak = 0;

/** Only a sample that answered counts; unknown still runs the helper. */
function gameKnownClosed(): boolean {
  return (IS_WINDOWS ? getWarframeProcessState() : isWarframeRunningCached()) === false;
}

function settleRun(ok: boolean, reason: HelperRunReason | null = null): boolean {
  _running = false;
  _lastRunOk = ok;
  _lastRunReason = ok ? null : (reason ?? "error");
  _notLoggedInStreak = _lastRunReason === "not-logged-in" ? _notLoggedInStreak + 1 : 0;
  _lastRunAt = Date.now();
  return ok;
}

/** A future mtime counts as fresh. Node turns overflowing delays into 1 ms. */
export function initialHelperPollDelayMs(intervalMs: number, ageMs: number): number {
  return Math.min(2_147_483_647, Math.max(0, intervalMs - Math.max(0, ageMs)));
}

/** Fast retry only for failures that resolve on their own within minutes;
 *  token-not-found is persistent and a rescan hits gigabytes of game memory. */
export function nextHelperPollDelayMs(
  ok: boolean,
  reason: HelperRunReason | null,
  intervalMs: number,
  notLoggedInStreak = 1,
): number {
  const delay = initialHelperPollDelayMs(intervalMs, 0);
  if (reason === "not-logged-in") {
    const step = Math.min(Math.max(1, notLoggedInStreak), NOT_LOGGED_IN_RETRY_MS.length) - 1;
    return Math.min(NOT_LOGGED_IN_RETRY_MS[step], delay);
  }
  if (reason === "game-not-running" || reason === "access-denied") {
    return Math.min(LOCAL_FAILURE_RETRY_MS, delay);
  }
  return delay;
}

export function shouldRetryAfterGameLogin(
  running: boolean,
  lastRunOk: boolean | null,
  reason: HelperRunReason | null,
): boolean {
  if (running) return true;
  if (lastRunOk === true) return false;
  return (
    reason === null ||
    reason === "game-not-running" ||
    reason === "not-logged-in" ||
    reason === "token-not-found" ||
    reason === "error"
  );
}

/** EE.log logs "Logging in as <name>" once the session is authenticated
 *  (AlecaFrame uses the same marker), and is recreated on game start. */
const EE_LOG_LOGIN_MARKER = "Logging in as ";

/** Chunked substring scan so a large EE.log never sits in memory at once. */
export async function fileContainsMarker(
  filePath: string,
  marker: string,
  chunkSize = 4 * 1024 * 1024,
): Promise<boolean> {
  let fh: fs.promises.FileHandle | null = null;
  try {
    fh = await fs.promises.open(filePath, "r");
    const buf = Buffer.alloc(chunkSize);
    let carry = "";
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, chunkSize, null);
      if (bytesRead <= 0) return false;
      const text = carry + buf.toString("utf8", 0, bytesRead);
      if (text.includes(marker)) return true;
      carry = text.slice(-marker.length);
    }
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/** A scan with no token is either the login screen or a login the scan missed;
 *  EE.log tells the two apart. */
async function classifyNotLoggedIn(): Promise<HelperRunReason> {
  const eeLogPath = resolveEeLogPath();
  if (!eeLogPath) return "not-logged-in";
  const loggedIn = await fileContainsMarker(eeLogPath, EE_LOG_LOGIN_MARKER);
  return loggedIn ? "token-not-found" : "not-logged-in";
}

/** Directory that holds the fetched inventory.json (named for the old external helper). */
function getHelperDir(): string {
  return userDataPath("api-helper");
}

/**
 * Files older versions left in userData: the downloaded helper (Windows exe and
 * Linux ELF), their download temp files, and the installer's preferences file.
 * An exact list on purpose; the api-helper directory itself still holds
 * inventory.json and must never be swept.
 */
function legacyHelperFilePaths(): string[] {
  return [
    userDataPath("api-helper", "warframe-api-helper.exe"),
    userDataPath("api-helper", "warframe-api-helper.exe.tmp"),
    userDataPath("api-helper", "warframe-api-helper"),
    userDataPath("api-helper", "warframe-api-helper.tmp"),
    userDataPath("setup-preferences.json"),
  ];
}

/** Best-effort one-time cleanup of files the removed helper download left behind. Never throws. */
export function removeLegacyHelperFiles(): void {
  const removed: string[] = [];
  try {
    for (const filePath of legacyHelperFilePaths()) {
      try {
        fs.unlinkSync(filePath);
        removed.push(path.basename(filePath));
      } catch (err) {
        const code = err && typeof err === "object" ? (err as { code?: unknown }).code : null;
        if (code !== "ENOENT") {
          log.warn(
            `Could not remove legacy file ${path.basename(filePath)}:`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }
  } catch (err) {
    log.warn("Legacy helper cleanup failed:", err instanceof Error ? err.message : String(err));
    return;
  }
  if (removed.length > 0) log.info(`Removed legacy helper files: ${removed.join(", ")}`);
}

function getInventoryTargetPath(): string {
  return path.join(getHelperDir(), "inventory.json");
}

function getInventoryMtime(): number | null {
  try {
    const stats = fs.statSync(getInventoryTargetPath());
    return stats.mtimeMs;
  } catch {
    return null;
  }
}

let _pcSpecs: PcSpecs | null = null;

/** RAM and thread count do not change while the app runs, so read them once. */
function getPcSpecs(): PcSpecs {
  if (!_pcSpecs) {
    const ramGiB = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
    const threads =
      typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
    _pcSpecs = { ramGiB, threads, recommendedScanProfile: recommendScanProfile(ramGiB, threads) };
  }
  return _pcSpecs;
}

export function getStatus(): HelperStatus {
  return {
    running: _running,
    lastRunAt: _lastRunAt,
    lastRunOk: _lastRunOk,
    lastRunReason: _lastRunReason,
    inventoryLastModified: getInventoryMtime(),
    pcSpecs: getPcSpecs(),
  };
}

// Linux reads the auth query from game memory and reuses the same inventory
// fetch as Windows.
async function runOnceLinux(started: number): Promise<boolean> {
  _running = true;
  log.info("Reading inventory auth from game memory...");

  if (gameMemoryDisabled()) return settleRun(false, "game-not-running");
  const result = await readGameAuthz().catch((err) => {
    if (started !== generation) return null;
    log.error("Game memory read failed:", err instanceof Error ? err.message : String(err));
    return null;
  });

  if (started !== generation) return false;
  if (!result?.authz) {
    if (result?.reason === "process-not-found") {
      log.warn("Warframe is not running - start the game and log in first.");
      return settleRun(false, "game-not-running");
    }
    if (result?.reason.startsWith("mem-open-")) {
      log.error(
        `Cannot read game memory (${result.reason}). Set kernel.yama.ptrace_scope=0, ` +
          "or grant cap_sys_ptrace (see the Linux section of the README).",
      );
      return settleRun(false, "access-denied");
    }
    log.warn("Auth params not in game memory - are you logged in and in your Orbiter?");
    const reason = await classifyNotLoggedIn();
    return started === generation && settleRun(false, reason);
  }

  log.info(`Auth acquired from game memory (${result.reason})`);
  const dest = getInventoryTargetPath();
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
  } catch {
    // dir already exists or cannot be created - fetch will surface any write error
  }
  try {
    await fetchInventoryWithAuthz(result.authz, dest, started);
    return started === generation && settleRun(true);
  } catch (err) {
    if (started !== generation) return false;
    log.error("Inventory fetch failed:", err instanceof Error ? err.message : String(err));
    return settleRun(false);
  }
}

export function runOnce(): Promise<boolean> {
  if (_inFlight) return _inFlight;

  const run = (IS_WINDOWS ? runOnceWindows(generation) : runOnceLinux(generation)).finally(() => {
    if (_inFlight === run) _inFlight = null;
  });
  _inFlight = run;
  return run;
}

// The external warframe-api-helper exe is no longer used: since build 2026.12.08.23.26
// the game keeps fewer than the three copies of the auth string it waits for. Our
// scan also reads login.php's response.
async function runOnceWindows(started: number): Promise<boolean> {
  _running = true;

  // The cache exists so low-CPU machines skip the expensive game-memory scan.
  const cached = codexProfile.getCachedAuthz();
  let authz = cached.authz;
  let reason = cached.reason;
  let fromCache = Boolean(authz);
  if (!authz) {
    const scanned = await scanAuthzWindows(started);
    if (started !== generation) return false;
    if ("failure" in scanned) return settleRun(false, scanned.failure);
    ({ authz, reason } = scanned);
  }

  for (;;) {
    log.info(`Auth acquired from ${fromCache ? "cache" : "game memory"} (${reason})`);
    try {
      const dest = getInventoryTargetPath();
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await fetchInventoryWithAuthz(authz, dest, started);
      return started === generation && settleRun(true);
    } catch (err) {
      if (started !== generation) return false;
      codexProfile.invalidateCachedAuthz();
      log.error("Inventory fetch failed:", err instanceof Error ? err.message : String(err));
      if (!fromCache) return settleRun(false, "api-failed");
    }
    // A cached token goes stale when the game restarts; rescan once before giving up.
    log.warn("Cached auth rejected - rescanning game memory.");
    const scanned = await scanAuthzWindows(started);
    if (started !== generation) return false;
    if ("failure" in scanned) return settleRun(false, scanned.failure);
    ({ authz, reason } = scanned);
    fromCache = false;
  }
}

/** Scan game memory, cache a found token, and classify a miss into a run reason. */
async function scanAuthzWindows(
  started: number,
): Promise<{ authz: string; reason: string } | { failure: HelperRunReason }> {
  log.info("Reading inventory auth from game memory...");
  const native = await readGameAuthzWin().catch((err) => {
    if (started !== generation) return null;
    log.warn("Native game-memory scan failed:", err instanceof Error ? err.message : String(err));
    return null;
  });

  if (started !== generation) return { failure: "game-not-running" };
  if (native?.authz) {
    // Write-through only: the caller uses the scanned token, not a disk re-read.
    codexProfile.cacheAuthz(native);
    return { authz: native.authz, reason: native.reason };
  }
  const failure = native ? await nativeAuthzReason(native.reason) : "error";
  if (started !== generation) return { failure };
  if (failure === "access-denied") {
    log.error(
      "Warframe is likely running as administrator - WFHelper cannot read an " +
        "elevated game. Restart Warframe without admin rights.",
    );
  }
  if (failure === "token-not-found") {
    log.error(
      "EE.log shows a login, so the game is running and logged in - the auth " +
        "token just was not found in game memory.",
    );
  }
  return { failure };
}

async function nativeAuthzReason(reason: string): Promise<HelperRunReason> {
  if (reason === "process-not-found") return "game-not-running";
  if (reason.startsWith("mem-open-")) {
    // GetLastError 5 = ERROR_ACCESS_DENIED (game elevated); else unexpected.
    return reason === "mem-open-5" ? "access-denied" : "error";
  }
  // A readable scan yielded no safe token; EE.log distinguishes the login screen
  // from a missed or ambiguous match.
  return classifyNotLoggedIn();
}

/** GET inventory.php with the authz read from game memory. Tries api.warframe.com first. */
async function fetchInventoryWithAuthz(
  authz: string,
  destPath: string,
  started: number,
): Promise<void> {
  codexProfile.noteAuthz(authz);
  const hosts = ["api.warframe.com", "mobile.warframe.com"];
  const headers: Record<string, string> = {
    "User-Agent": "Mozilla/5.0",
    Accept: "application/json,*/*",
  };
  let lastErr: unknown = null;
  for (const host of hosts) {
    const url = `https://${host}/api/inventory.php${authz}`;
    try {
      const res = await httpsGetBuffer(url, headers, MAX_INVENTORY_RESPONSE_BYTES);
      if (started !== generation) return;
      if (res.statusCode === 200 && res.body.length > 0) {
        codexProfile.noteInventorySnapshot(authz, res.body);
        fs.writeFileSync(destPath, res.body);
        log.info(`Inventory fetched from ${host} (${res.body.length} bytes)`);
        // Not awaited: vendor stock is extra, so it never delays or fails the inventory run.
        void refreshLiveVendors(authz, host, httpsGetBuffer, () => started === generation);
        return;
      }
      lastErr = new Error(`${host} returned HTTP ${res.statusCode} (${res.body.length} bytes)`);
      log.warn(String(lastErr));
    } catch (err) {
      if (started !== generation) return;
      lastErr = err;
      log.warn(`${host} request error:`, err instanceof Error ? err.message : String(err));
    }
  }
  throw lastErr ?? new Error("All inventory hosts failed");
}

/** Preserve the inventory mtime cooldown across restarts.
 * `onRunComplete` lets first-run installs attach their initially absent file. */
export function startPolling(
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
  onRunComplete?: (ok: boolean) => void,
): void {
  // The chained timeouts leave both timer handles null while a run is in
  // flight, so the timers alone cannot guard against a second chain.
  if (_pollingActive) return;

  log.info("Inventory auth is read directly from game memory (no external helper).");
  _pollingActive = true;
  const session = pollSession;

  log.info(`Starting helper polling every ${(intervalMs / 60_000).toFixed(0)} min`);

  const mtime = getInventoryMtime();
  const ageMs = mtime !== null ? Date.now() - mtime : Infinity;
  const initialDelay = initialHelperPollDelayMs(intervalMs, ageMs);

  const scheduleNext = () => {
    if (session !== pollSession || !_pollingActive || _pollTimer) return;
    const delay = nextHelperPollDelayMs(
      _lastRunOk === true,
      _lastRunReason,
      intervalMs,
      _notLoggedInStreak,
    );
    if (delay < intervalMs && !_waitingForGame) {
      log.info(
        `Last run failed before reaching the API (${_lastRunReason}) - ` +
          `retrying in ${Math.round(delay / 1000)}s`,
      );
    }
    _pollTimer = setTimeout(() => {
      _pollTimer = null;
      runScheduled();
    }, delay);
  };

  const runAndNotify = () => {
    _waitingForGame = false;
    void runOnce().then((ok) => {
      if (session !== pollSession) return;
      try {
        onRunComplete?.(ok);
      } catch (err) {
        log.warn("onRunComplete handler threw:", err instanceof Error ? err.message : String(err));
      }
      scheduleNext();
    });
  };
  _runAndNotify = runAndNotify;

  // Settles exactly as a scan of a closed game would, so a later login still
  // gets its fast fetch; only the scan is saved.
  const runScheduled = () => {
    if (_running || !gameKnownClosed()) {
      runAndNotify();
      return;
    }
    if (!_waitingForGame) log.info("Warframe is not running - helper runs wait for the game");
    _waitingForGame = true;
    settleRun(false, "game-not-running");
    scheduleNext();
  };

  if (initialDelay === 0) {
    runScheduled();
  } else {
    log.info(
      `inventory.json was refreshed ${(ageMs / 60_000).toFixed(1)} min ago - ` +
        `deferring first run by ${(initialDelay / 60_000).toFixed(1)} min`,
    );
    // Treat the existing inventory.json as our "last successful run" so the
    // titlebar status reflects reality instead of showing "WF data missing".
    _lastRunAt = mtime;
    _lastRunOk = true;
    _startupTimer = setTimeout(() => {
      _startupTimer = null;
      runScheduled();
    }, initialDelay);
  }
}

export function runAfterGameLogin(): void {
  if (
    !_pollingActive ||
    _loginRetryTimer ||
    !shouldRetryAfterGameLogin(_running, _lastRunOk, _lastRunReason)
  ) {
    return;
  }

  const retry = () => {
    _loginRetryTimer = null;
    if (!_pollingActive || !shouldRetryAfterGameLogin(_running, _lastRunOk, _lastRunReason)) return;
    if (_running) {
      _loginRetryTimer = setTimeout(retry, 250);
      return;
    }
    if (_startupTimer) {
      clearTimeout(_startupTimer);
      _startupTimer = null;
    }
    if (_pollTimer) {
      clearTimeout(_pollTimer);
      _pollTimer = null;
    }
    log.info("Warframe login completed - retrying inventory helper");
    _runAndNotify?.();
  };

  _loginRetryTimer = setTimeout(retry, 250);
}

export function stopPolling(): void {
  pollSession += 1;
  _pollingActive = false;
  _runAndNotify = null;
  _waitingForGame = false;
  _notLoggedInStreak = 0;
  if (_startupTimer) {
    clearTimeout(_startupTimer);
    _startupTimer = null;
  }
  if (_pollTimer) {
    clearTimeout(_pollTimer);
    _pollTimer = null;
  }
  if (_loginRetryTimer) {
    clearTimeout(_loginRetryTimer);
    _loginRetryTimer = null;
  }
}

/** Stop polling and discard late helper results during app quit. */
export function cancelForQuit(): void {
  stopPolling();
  generation += 1;
  _running = false;
  _inFlight = null;
}

function assertHttps(url: string): void {
  if (!url.startsWith("https://")) {
    throw new Error(`Refusing non-HTTPS URL: ${url}`);
  }
}

/** Simple wrapper around https.get that returns a Buffer. HTTPS-only. */
function httpsGetBuffer(
  url: string,
  headers: Record<string, string>,
  maxBytes: number,
): Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    assertHttps(url);
    const request = https.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      let received = 0;
      res.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > maxBytes) {
          res.destroy(new Error(`Response exceeded ${maxBytes} byte limit`));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () =>
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[] | undefined>,
          body: Buffer.concat(chunks),
        }),
      );
      res.on("error", reject);
    });
    request.setTimeout(NETWORK_TIMEOUT_MS, () => {
      request.destroy(new Error("Request timed out"));
    });
    request.on("error", reject);
  });
}
