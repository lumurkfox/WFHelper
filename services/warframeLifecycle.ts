import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { app } from "electron";

import { writeFileAtomicSync } from "./atomicFile";
import { withScope } from "./logger";
import { userDataPath } from "./userDataPath";
import { getWarframeProcessState } from "./warframeStatus";
import { normalizeErrorMessage } from "../config/shared/errors";
import type { WarframeWatcherStatus } from "../config/shared/warframeWatcher";

const log = withScope("WarframeLifecycle");
const LOGIN_ITEM_NAME = "WFHelperWarframeWatcher";
const LEGACY_TASK_NAME = "WFHelperWarframeWatcher";
const TASK_FOLDER = "WFHelper";
const EXIT_GRACE_MS = 10_000;
const HEARTBEAT_FILE = "warframe-watcher-heartbeat.json";
/** The watcher writes its heartbeat every 30 s; four missed writes mean it is gone. */
const HEARTBEAT_STALE_MS = 120_000;
const HEALTH_CHECK_MS = 3 * 60_000;

function systemRoot(): string {
  return process.env.SystemRoot || "C:\\Windows";
}

function conhostPath(): string {
  return path.join(systemRoot(), "System32", "conhost.exe");
}

function runSchtasks(args: string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(
      path.join(systemRoot(), "System32", "schtasks.exe"),
      args,
      { windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        const output = `${stdout ?? ""} ${stderr ?? ""}`.trim();
        if (error) resolve({ ok: false, output: output || normalizeErrorMessage(error) });
        else resolve({ ok: true, output });
      },
    );
  });
}

/** schtasks error text is localized, so absence is probed instead of matched. */
async function removeTask(name: string): Promise<void> {
  if (!(await runSchtasks(["/Query", "/TN", name])).ok) return;
  const removed = await runSchtasks(["/Delete", "/TN", name, "/F"]);
  if (!removed.ok) {
    log.warn(`Could not remove the sign-in task ${name}:`, removed.output || "unknown error");
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** schtasks rejects a UTF-8 task file outright ("encoding cannot be changed"). */
function encodeTaskXml(xml: string): Uint8Array {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]);
}

function accountName(): string {
  return process.env.USERNAME || os.userInfo().username;
}

function taskUserId(): string {
  const domain = process.env.USERDOMAIN || process.env.COMPUTERNAME || "";
  return domain ? `${domain}\\${accountName()}` : accountName();
}

/** The task is per-account: its trigger, principal and userData paths are. The
 *  uninstaller rebuilds this name from %USERNAME%. */
function watcherTaskName(): string {
  return `${TASK_FOLDER}\\WarframeWatcher-${accountName()}`;
}

/** conhost --headless allocates no console; powershell.exe alone paints one until
 *  -WindowStyle Hidden applies, and Windows Terminal ignores that switch entirely.
 *
 *  Instances run in parallel (not IgnoreNew) because the app also runs this task to
 *  start the watcher: under IgnoreNew a watcher retiring after an update is still a
 *  running instance and would swallow that run, leaving no watcher until the next
 *  repeat. The script's own mutex keeps a single watcher active: a repeat run that
 *  finds a healthy holder of the same revision leaves within a second, while a run
 *  that finds a retiring or silent holder waits up to 20 s to take over.
 *
 *  The logon trigger starts the watcher at sign-in. A time trigger that starts at
 *  registration repeats every 10 minutes from then on, so Windows starts a watcher
 *  that died, in this session too (a repetition on the logon trigger would wait for
 *  the next sign-in). There is no RestartOnFailure: the task runs conhost.exe, which
 *  exits 0 whatever the watcher's exit code, so Windows never sees a failure. */
/** Task Scheduler reads a StartBoundary without an offset as local time. */
function localTimestamp(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
  );
}

function watcherTaskXml(powershell: string, watcherArgs: string[], registeredAt: Date): string {
  const user = escapeXml(taskUserId());
  const command = escapeXml(conhostPath());
  const quoted = watcherArgs.map((arg) => (arg.includes(" ") ? `"${arg}"` : arg));
  const taskArgs = escapeXml(["--headless", `"${powershell}"`, ...quoted].join(" "));
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>WFHelper</Author>
    <Description>Starts WFHelper when Warframe launches and closes it after Warframe exits. Remove this task to turn the feature off.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${user}</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT10M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>${localTimestamp(registeredAt)}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>${command}</Command><Arguments>${taskArgs}</Arguments></Exec>
  </Actions>
</Task>`;
}

function watcherFiles() {
  return {
    configFile: userDataPath("warframe-watcher.json"),
    scriptFile: userDataPath("warframe-watcher.ps1"),
    heartbeatFile: userDataPath(HEARTBEAT_FILE),
  };
}

function watcherCommand(): { powershell: string; args: string[] } {
  const { configFile, scriptFile } = watcherFiles();
  const powershell = path.join(
    systemRoot(),
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle",
    "Hidden",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptFile,
    "-ConfigPath",
    configFile,
    "-ExpectedExecutable",
    process.execPath,
  ];
  return { powershell, args };
}

/** Starts the watcher outside the app, or throws with the reason Windows gave. */
async function startWatcherProcess(): Promise<void> {
  if (!process.env.WFHELPER_USER_DATA) {
    // The app's own child cannot host the watcher: conhost --headless exits at once
    // when its standard handles are null, as they are for a detached child, and an
    // attached powershell.exe dies with the app (Node's kill-on-close job). Task
    // Scheduler runs the sign-in task's command outside the app, as at sign-in.
    const started = await runSchtasks(["/Run", "/TN", watcherTaskName()]);
    if (!started.ok) throw new Error(started.output || "unknown error");
    return;
  }
  // A sandbox registers no task, so its launch is only observed, never hosted.
  const { powershell, args } = watcherCommand();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(conhostPath(), ["--headless", powershell, ...args], {
      windowsHide: true,
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

let enabled = false;
let configured = false;
let seenGame = false;
let absentSince: number | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let healthTimer: ReturnType<typeof setInterval> | null = null;
let quitApp: (() => void) | null = null;
let queue: Promise<void> = Promise.resolve();

/** Whether the watcher wrote its heartbeat recently. Never asks Task Scheduler:
 *  its status text is localized, and a task can read Running with a hung script. */
export function getWarframeWatcherStatus(): WarframeWatcherStatus {
  if (process.platform !== "win32") return { running: false };
  try {
    const beat: unknown = JSON.parse(fs.readFileSync(watcherFiles().heartbeatFile, "utf8"));
    const stamp = (beat as { timestamp?: unknown } | null)?.timestamp;
    const written = typeof stamp === "string" ? Date.parse(stamp) : NaN;
    if (!Number.isFinite(written)) return { running: false };
    // A clock set far backwards leaves a stamp in the future; neither is fresh.
    return { running: Math.abs(Date.now() - written) <= HEARTBEAT_STALE_MS };
  } catch {
    return { running: false };
  }
}

function startHealthCheck(): void {
  if (healthTimer) return;
  healthTimer = setInterval(() => void checkWatcherHealth(), HEALTH_CHECK_MS);
  healthTimer.unref();
}

function stopHealthCheck(): void {
  if (healthTimer) clearInterval(healthTimer);
  healthTimer = null;
}

async function checkWatcherHealth(): Promise<void> {
  if (!enabled || getWarframeWatcherStatus().running) return;
  log.warn("The watcher's heartbeat is stale or missing; starting it again");
  try {
    await restartWarframeWatcher();
  } catch (error) {
    log.warn("Could not start the watcher again:", normalizeErrorMessage(error));
  }
}

/** Starts the watcher the way enabling the setting does. A healthy watcher of the
 *  same revision makes the new run leave at once, so this is safe when it still runs.
 *  A holder whose heartbeat went stale is stopped by the new run, which takes over,
 *  but only when it is verified to be this config's watcher; otherwise the new run
 *  exits with code 2 and leaves it alone, so a start can still end with no watcher. */
export function restartWarframeWatcher(): Promise<void> {
  const result = queue.then(async () => {
    if (!enabled) throw new Error("Warframe automatic launch is turned off");
    await startWatcherProcess();
  });
  queue = result.catch(() => undefined);
  return result;
}

function tick(): void {
  if (!enabled || !quitApp) return;
  const running = getWarframeProcessState();
  if (running === null) {
    absentSince = null;
  } else if (running) {
    seenGame = true;
    absentSince = null;
  } else if (seenGame) {
    absentSince ??= Date.now();
    if (Date.now() - absentSince >= EXIT_GRACE_MS) {
      seenGame = false;
      log.info("Warframe exited; closing WFHelper");
      quitApp();
    }
  }
}

async function apply(nextEnabled: boolean): Promise<void> {
  if (process.platform !== "win32") {
    if (nextEnabled) throw new Error("Warframe automatic launch is supported on Windows only");
    return;
  }
  if (configured && enabled === nextEnabled) return;
  const { configFile, scriptFile, heartbeatFile } = watcherFiles();
  if (!enabled && !nextEnabled && !fs.existsSync(configFile) && !fs.existsSync(scriptFile)) {
    configured = true;
    if (!process.env.WFHELPER_USER_DATA) {
      try {
        await removeTask(watcherTaskName());
      } catch (error) {
        log.warn("Could not check the sign-in task:", normalizeErrorMessage(error));
      }
    }
    return;
  }
  const { powershell, args } = watcherCommand();
  const taskFile = userDataPath("warframe-watcher-task.xml");
  const register = async (value: boolean): Promise<void> => {
    if (process.env.WFHELPER_USER_DATA) return;
    app.setLoginItemSettings({ name: LOGIN_ITEM_NAME, openAtLogin: false });
    await removeTask(LEGACY_TASK_NAME);
    const name = watcherTaskName();
    if (!value) {
      await removeTask(name);
      fs.rmSync(taskFile, { force: true });
      return;
    }
    writeFileAtomicSync(taskFile, encodeTaskXml(watcherTaskXml(powershell, args, new Date())));
    const created = await runSchtasks(["/Create", "/TN", name, "/XML", taskFile, "/F"]);
    if (!created.ok) {
      throw new Error(`Windows refused the sign-in task: ${created.output || "unknown error"}`);
    }
  };
  const startWatcher = async (): Promise<void> => {
    try {
      await startWatcherProcess();
    } catch (error) {
      // A sandbox launch that fails is a failed enable.
      if (process.env.WFHELPER_USER_DATA) throw error;
      // The task is registered, so a refused run is not a failed enable: keep it for sign-in.
      log.warn(
        `Could not start the watcher now; it will start at the next Windows sign-in: ${normalizeErrorMessage(error)}`,
      );
    }
  };
  const previous = fs.existsSync(configFile) ? fs.readFileSync(configFile, "utf8") : null;
  const previousScript = fs.existsSync(scriptFile) ? fs.readFileSync(scriptFile, "utf8") : null;
  try {
    if (nextEnabled) {
      const source = app.isPackaged
        ? path.join(process.resourcesPath, "scripts", "warframe-watcher.ps1")
        : path.join(app.getAppPath(), "scripts", "warframe-watcher.ps1");
      const script = fs.readFileSync(source, "utf8");
      const launch = {
        executable: process.execPath,
        arguments: [...(app.isPackaged ? [] : [`"${app.getAppPath()}"`]), "--warframe-auto-launch"],
        exitGraceMs: EXIT_GRACE_MS,
      };
      const revision = createHash("sha256")
        .update(script)
        .update(JSON.stringify(launch))
        .digest("hex");
      if (!fs.existsSync(scriptFile) || fs.readFileSync(scriptFile, "utf8") !== script) {
        writeFileAtomicSync(scriptFile, script);
      }
      writeFileAtomicSync(
        configFile,
        JSON.stringify({ enabled: true, revision, ...launch, appPid: process.pid }),
      );
    } else {
      writeFileAtomicSync(configFile, JSON.stringify({ enabled: false }));
    }
    await register(nextEnabled);
    if (nextEnabled) await startWatcher();
    else {
      fs.rmSync(scriptFile, { force: true });
      fs.rmSync(configFile, { force: true });
      fs.rmSync(heartbeatFile, { force: true });
    }
    enabled = nextEnabled;
    configured = true;
    if (enabled) startHealthCheck();
    else stopHealthCheck();
    seenGame = false;
    absentSince = null;
    tick();
  } catch (error) {
    if (previous !== null) writeFileAtomicSync(configFile, previous);
    else writeFileAtomicSync(configFile, JSON.stringify({ enabled: false }));
    if (previousScript !== null) writeFileAtomicSync(scriptFile, previousScript);
    else fs.rmSync(scriptFile, { force: true });
    try {
      await register(enabled);
    } catch (rollbackError) {
      log.warn("Could not restore the sign-in task:", normalizeErrorMessage(rollbackError));
    }
    log.warn("Could not configure automatic launch:", normalizeErrorMessage(error));
    throw error;
  }
}

export function configureWarframeLifecycle(nextEnabled: boolean): Promise<void> {
  const result = queue.then(() => apply(nextEnabled));
  queue = result.catch(() => undefined);
  return result;
}

export function startWarframeLifecycle(quit: () => void): void {
  quitApp = quit;
  if (timer) return;
  timer = setInterval(tick, 2000);
  timer.unref();
}

export function stopWarframeLifecycle(): void {
  if (timer) clearInterval(timer);
  timer = null;
  stopHealthCheck();
  quitApp = null;
}
