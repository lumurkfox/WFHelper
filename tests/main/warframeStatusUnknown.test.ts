import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  processes: [{ pid: 2, name: "Warframe.x64.exe" }] as { pid: number; name: string }[] | null,
  sessionOf: ((pid: number) => (pid === 1 ? 1 : 1)) as (pid: number) => number | null,
  commandLine: "Warframe.x64.exe -cluster:public",
  commandLineReadable: true,
  exePath: null as string | null,
}));

vi.mock("../../services/win32Process", () => ({
  enumProcessNames: vi.fn(() => probe.processes),
  getProcessSessionId: vi.fn((pid: number) => probe.sessionOf(pid)),
  // Stands in for the temp-folder rule: a path under \\temp\\ is a test stand-in.
  isWarframeExePath: vi.fn(
    (file: string) =>
      file.toLowerCase().endsWith("\\warframe.x64.exe") && !file.toLowerCase().includes("\\temp\\"),
  ),
  queryExePath: vi.fn(() =>
    probe.exePath ? { status: "ok", path: probe.exePath } : { status: "unknown" },
  ),
  queryCommandLine: vi.fn(() =>
    probe.commandLineReadable
      ? { status: "ok", commandLine: probe.commandLine }
      : { status: "unreadable" },
  ),
}));

vi.mock("../../services/x11WindowQuery", () => ({
  findWindowBoundsMatching: vi.fn(() => null),
  isActiveWindowMatching: vi.fn(() => false),
}));

vi.mock("electron", () => ({
  screen: { getDisplayMatching: vi.fn(() => ({ id: 7 })) },
  app: { once: vi.fn(), getPath: vi.fn(() => "/tmp") },
}));

const realPlatform = process.platform;

async function loadStatus() {
  vi.resetModules();
  return await import("../../services/warframeStatus");
}

describe("warframe status keeps an unknown process sample from reading as an exit", () => {
  beforeEach(() => {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    probe.processes = [{ pid: 2, name: "Warframe.x64.exe" }];
    probe.sessionOf = () => 1;
    probe.commandLine = "Warframe.x64.exe -cluster:public";
    probe.commandLineReadable = true;
    probe.exePath = null;
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
    vi.useRealTimers();
  });

  it("holds the running state when process enumeration stops answering", async () => {
    const status = await loadStatus();

    const running = await status.getStatus({ force: true });
    expect(running.isOpen).toBe(true);
    expect(running.processRunning).toBe(true);

    probe.processes = null;
    const unknown = await status.getStatus({ force: true });
    expect(unknown.isOpen).toBe(true);
    expect(unknown.processRunning).toBe(true);
  });

  it("holds the running state when the game pid cannot be opened", async () => {
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).isOpen).toBe(true);

    probe.sessionOf = (pid: number) => (pid === process.pid ? 1 : null);
    const unknown = await status.getStatus({ force: true });
    expect(unknown.isOpen).toBe(true);
  });

  it("still reports an exit once a sample actually answers false", async () => {
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).isOpen).toBe(true);

    probe.processes = [{ pid: 2, name: "explorer.exe" }];
    const closed = await status.getStatus({ force: true });
    expect(closed.isOpen).toBe(false);
    expect(closed.processRunning).toBe(false);
  });

  it("reports not running when the first sample is already unknown", async () => {
    probe.processes = null;
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).isOpen).toBe(false);
    expect(status.isWarframeRunningCached()).toBeNull();
  });

  it("stops reporting a held state as known once no sample answers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const status = await loadStatus();

    probe.processes = [{ pid: 2, name: "explorer.exe" }];
    await status.getStatus({ force: true });
    expect(status.isWarframeRunningCached()).toBe(false);

    probe.processes = null;
    for (let poll = 0; poll < 12; poll++) {
      vi.setSystemTime(Date.now() + 3_000);
      expect((await status.getStatus({ force: true })).processRunning).toBe(false);
    }
    expect(status.isWarframeRunningCached()).toBeNull();
  });

  it("does not take a test stand-in in the temp folder for the game", async () => {
    probe.commandLine =
      '"C:\\Users\\P\\AppData\\Local\\Temp\\wfhelper-dbwin-x\\Warframe.x64.exe" emitter.cjs';
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(false);
  });

  it("takes the game started by its full path", async () => {
    probe.commandLine =
      '"D:\\Steam\\steamapps\\common\\Warframe\\Warframe.x64.exe" -cluster:public';
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(true);
  });

  it("takes the game started by an unquoted path with spaces", async () => {
    probe.commandLine =
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Warframe\\Warframe.x64.exe -cluster:public";
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(true);
  });

  it("does not take an unreadable command line of a temp stand-in for the game", async () => {
    probe.commandLineReadable = false;
    probe.exePath = "C:\\Users\\P\\AppData\\Local\\Temp\\wfhelper-dbwin-x\\Warframe.x64.exe";
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(false);
  });

  it("keeps an unreadable command line of the installed game as the game", async () => {
    probe.commandLineReadable = false;
    probe.exePath = "D:\\Steam\\steamapps\\common\\Warframe\\Warframe.x64.exe";
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(true);
  });

  it("keeps a process whose command line and exe path are both unreadable as the game", async () => {
    probe.commandLineReadable = false;
    const status = await loadStatus();

    expect((await status.getStatus({ force: true })).processRunning).toBe(true);
  });

  it("reads no exe path once the command line answers", async () => {
    const win32 = await import("../../services/win32Process");
    const status = await loadStatus();

    vi.mocked(win32.queryExePath).mockClear();
    await status.getStatus({ force: true });
    expect(win32.queryExePath).not.toHaveBeenCalledWith(2);
  });
});
