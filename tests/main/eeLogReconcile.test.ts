import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Monitor = typeof import("../../services/eeLogMonitor");

const hoisted = vi.hoisted(() => ({
  logPath: "",
  dbwinActive: true,
  emitDbwinLine: null as ((line: string) => void) | null,
}));

vi.mock("chokidar", () => ({
  default: { watch: () => ({ on: () => undefined, close: () => undefined }) },
}));

vi.mock("../../services/eeLogPath", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/eeLogPath")>()),
  resolveEeLogPath: () => hoisted.logPath,
}));

vi.mock("../../services/dbwinMonitor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/dbwinMonitor")>()),
  isDbwinActive: () => hoisted.dbwinActive,
  startDbwinWorker: (onLine: (line: string) => void) => {
    hoisted.emitDbwinLine = onLine;
  },
  stopDbwinWorker: () => undefined,
}));

const ORIGINAL_PLATFORM = process.platform;
const WHISPER =
  "Script [Info]: ChatRedux.lua: ChatRedux::AddTab: Adding tab with channel name: FDarkNight7659 to index 5";
const RELIC = "Script [Info]: ThemedProjectionManager.lua: LoadingCompleteEnd";
const REWARD = "Script [Info]: ProjectionRewardChoice.lua: Pause countdown done";
const TRADE = "Script [Info]: TradingPost.lua: Starting trade with: SomeTrader";
const FILLER = "Sys [Info]: padding line so the file is longer than the replacement";

describe("DBWIN and EE.log copies of one game line", () => {
  let tmpDir = "";
  let monitor: Monitor;
  const onInGameMessage = vi.fn();
  const onRelicSelectionOpen = vi.fn();
  const onRewardTrigger = vi.fn();
  const onTradingPartner = vi.fn();

  function appendFile(text: string): void {
    fs.appendFileSync(hoisted.logPath, `${text}\n`);
    monitor.forceEeLogPoll();
  }

  function fileCopy(text: string, stamp = "1281.547"): void {
    appendFile(`${stamp} ${text}`);
  }

  beforeEach(async () => {
    // The monitor keeps cooldown and uptime state at module level; start each test clean.
    vi.resetModules();
    monitor = await import("../../services/eeLogMonitor");
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-reconcile-"));
    hoisted.logPath = path.join(tmpDir, "EE.log");
    fs.writeFileSync(hoisted.logPath, "");
    hoisted.dbwinActive = true;
    hoisted.emitDbwinLine = null;
    onInGameMessage.mockClear();
    onRelicSelectionOpen.mockClear();
    onRewardTrigger.mockClear();
    onTradingPartner.mockClear();
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    vi.useFakeTimers();
    monitor.startWatching({
      onInGameMessage,
      onRelicSelectionOpen,
      onRewardTrigger,
      onTradingPartner,
    });
  });

  afterEach(() => {
    monitor.stopWatching();
    vi.useRealTimers();
    Object.defineProperty(process, "platform", { value: ORIGINAL_PLATFORM, configurable: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each([31_000, 60_000])("notifies a whisper once when the file copy trails by %i ms", (lag) => {
    hoisted.emitDbwinLine?.(WHISPER);
    expect(onInGameMessage).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(lag);
    fileCopy(WHISPER);
    expect(onInGameMessage).toHaveBeenCalledTimes(1);
    expect(onInGameMessage).toHaveBeenCalledWith("DarkNight7659");
  });

  it("notifies a whisper that only the file delivered", () => {
    fileCopy(WHISPER);
    expect(onInGameMessage).toHaveBeenCalledTimes(1);
  });

  it("notifies again for the same text after the game restarts", () => {
    hoisted.emitDbwinLine?.(WHISPER);
    vi.advanceTimersByTime(31_000);
    appendFile(FILLER);
    fileCopy(WHISPER);
    expect(onInGameMessage).toHaveBeenCalledTimes(1);

    // New session: the log restarts shorter than before.
    fs.writeFileSync(hoisted.logPath, "1.000 Sys [Info]: boot\n");
    vi.advanceTimersByTime(2_500); // the poll checks for truncation every 2 s
    hoisted.emitDbwinLine?.(WHISPER);
    expect(onInGameMessage).toHaveBeenCalledTimes(2);
  });

  it("does not pair a pending realtime line with the next session's file line", () => {
    hoisted.emitDbwinLine?.(TRADE);
    expect(onTradingPartner).toHaveBeenCalledTimes(1);
    appendFile(FILLER);

    fs.writeFileSync(hoisted.logPath, "1.000 Sys [Info]: boot\n");
    vi.advanceTimersByTime(2_500); // the poll checks for truncation every 2 s
    fileCopy(TRADE, "2.000");
    expect(onTradingPartner).toHaveBeenCalledTimes(2);
  });

  it("opens the relic picker once", () => {
    hoisted.emitDbwinLine?.(RELIC);
    vi.advanceTimersByTime(300);
    expect(onRelicSelectionOpen).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    fileCopy(RELIC);
    vi.advanceTimersByTime(300);
    expect(onRelicSelectionOpen).toHaveBeenCalledTimes(1);
  });

  it("triggers the reward scan once", () => {
    hoisted.emitDbwinLine?.(REWARD);
    vi.advanceTimersByTime(250);
    expect(onRewardTrigger).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    fileCopy(REWARD);
    vi.advanceTimersByTime(250);
    expect(onRewardTrigger).toHaveBeenCalledTimes(1);
  });

  it("reports a trade partner once", () => {
    hoisted.emitDbwinLine?.(TRADE);
    vi.advanceTimersByTime(31_000);
    fileCopy(TRADE);
    expect(onTradingPartner).toHaveBeenCalledTimes(1);
    expect(onTradingPartner).toHaveBeenCalledWith("SomeTrader");
  });

  it("still dispatches file-only lines when DBWIN is inactive", () => {
    hoisted.dbwinActive = false;
    fileCopy(RELIC);
    vi.advanceTimersByTime(300);
    expect(onRelicSelectionOpen).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3_500); // rewards are held back while the picker renders
    fileCopy(REWARD);
    vi.advanceTimersByTime(250);
    expect(onRewardTrigger).toHaveBeenCalledTimes(1);

    fileCopy(TRADE);
    expect(onTradingPartner).toHaveBeenCalledTimes(1);
  });

  it("keeps handing both copies to line listeners", () => {
    const seen: Array<[string, string]> = [];
    const unsubscribe = monitor.addLineListener((line, source) => seen.push([line, source]));

    hoisted.emitDbwinLine?.(TRADE);
    vi.advanceTimersByTime(31_000);
    fileCopy(TRADE);
    unsubscribe();

    expect(seen).toEqual([
      [TRADE, "dbwin"],
      [`1281.547 ${TRADE}`, "file"],
    ]);
  });
});
