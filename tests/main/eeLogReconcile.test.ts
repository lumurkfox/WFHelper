import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Monitor = typeof import("../../services/eeLogMonitor");

const hoisted = vi.hoisted(() => ({
  logPath: "",
  dbwinActive: true,
  emitDbwinLine: null as ((line: string) => void) | null,
  logInfo: vi.fn(),
}));

vi.mock("../../services/logger", () => ({
  withScope: () => ({
    info: hoisted.logInfo,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    time: () => undefined,
    timeEnd: () => undefined,
  }),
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
const tabOpen = (channel: string, index = 5) =>
  `Script [Info]: ChatRedux.lua: ChatRedux::AddTab: Adding tab with channel name: ${channel} to index ${index}`;
const tabClose = (name: string) =>
  `Script [Info]: ChatRedux.lua: ChatRedux::RemoveTab: Removing tab with name ${name}, pSkipRedraw: nil`;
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
    hoisted.logInfo.mockClear();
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

  describe("whisper tabs", () => {
    const GLYPH_UTF8 = "\ue000";
    const GLYPH_LATIN1 = "\u00ee\u0080\u0080"; // the same glyph as DBWIN decodes it
    const conversationLogs = () =>
      hoisted.logInfo.mock.calls
        .map(([text]) => String(text))
        .filter((t) => /conversation/i.test(t));

    it("stays quiet for a second AddTab while the tab is open", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 5));
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
      expect(onInGameMessage).toHaveBeenCalledTimes(1);
    });

    it("notifies again after the tab was closed, and ignores the late file copies", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      hoisted.emitDbwinLine?.(tabClose("FDarkNight7659"));
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(45_000);
      fileCopy(tabOpen("FDarkNight7659"), "100.000");
      fileCopy(tabClose("FDarkNight7659"), "110.000");
      fileCopy(tabOpen("FDarkNight7659"), "120.000");
      expect(onInGameMessage).toHaveBeenCalledTimes(2);

      // The tab is still open: a repeat does not notify, a real close then reopen does.
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(2);
      hoisted.emitDbwinLine?.(tabClose("FDarkNight7659"));
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(3);
    });

    it("tracks senders independently", () => {
      hoisted.emitDbwinLine?.(tabOpen("FAlpha"));
      hoisted.emitDbwinLine?.(tabOpen("FBeta"));
      hoisted.emitDbwinLine?.(tabClose("FAlpha"));
      hoisted.emitDbwinLine?.(tabOpen("FBeta"));
      expect(onInGameMessage.mock.calls).toEqual([["Alpha"], ["Beta"]]);
    });

    it("notifies for a whisper tab only the file delivered, then closes it from the file", () => {
      fileCopy(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(1);
      fileCopy(tabClose("FDarkNight7659"), "1290.000");
      fileCopy(tabOpen("FDarkNight7659"), "1300.000");
      expect(onInGameMessage).toHaveBeenCalledTimes(2);
    });

    it("resolves the platform glyph to the same sender across sources", () => {
      hoisted.emitDbwinLine?.(tabOpen(`FName${GLYPH_LATIN1}`));
      expect(onInGameMessage).toHaveBeenLastCalledWith("Name");
      fileCopy(tabOpen(`FName${GLYPH_UTF8}`)); // late copy of the same line
      expect(onInGameMessage).toHaveBeenCalledTimes(1);

      fileCopy(tabClose(`FName${GLYPH_UTF8}`), "1290.000");
      hoisted.emitDbwinLine?.(tabOpen(`FName${GLYPH_LATIN1}`));
      expect(onInGameMessage).toHaveBeenCalledTimes(2);
      hoisted.emitDbwinLine?.(tabClose(`FName${GLYPH_LATIN1}`));
      hoisted.emitDbwinLine?.(tabOpen(`FName${GLYPH_UTF8}`));
      expect(onInGameMessage).toHaveBeenCalledTimes(3);
    });

    it("forgets open tabs when the game restarts", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      appendFile(FILLER);
      expect(onInGameMessage).toHaveBeenCalledTimes(1);

      fs.writeFileSync(hoisted.logPath, "1.000 Sys [Info]: boot\n");
      vi.advanceTimersByTime(2_500); // the poll checks for truncation every 2 s
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(2);
    });

    it("forgets open tabs on a new login", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      hoisted.emitDbwinLine?.("Sys [Info]: MainMenu::LoginDone result=true");
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(2);
    });

    it("ignores non-whisper tabs and keeps whisper state untouched", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      hoisted.emitDbwinLine?.(tabOpen("Q_EN_NA", 2));
      hoisted.emitDbwinLine?.(tabClose("Q_EN_NA"));
      hoisted.emitDbwinLine?.(tabOpen("Region", 1));
      hoisted.emitDbwinLine?.(tabClose("Region"));
      expect(onInGameMessage).toHaveBeenCalledTimes(1);

      // The whisper tab is still open, so a repeat stays quiet.
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      expect(onInGameMessage).toHaveBeenCalledTimes(1);
    });

    it("logs one info line per notification with sender, source and staleness", () => {
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
      hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6)); // suppressed: no log
      fileCopy(tabOpen("FDarkNight7659"), "100.000"); // late copy: no log
      expect(conversationLogs()).toEqual([
        "[EELog] In-game conversation from: DarkNight7659 (via dbwin, 0ms stale)",
      ]);

      hoisted.emitDbwinLine?.(tabClose("FDarkNight7659"));
      fileCopy(tabOpen("FDarkNight7659"), "200.000");
      const logs = conversationLogs();
      expect(logs).toHaveLength(2);
      expect(logs[1]).toMatch(/from: DarkNight7659 \(via file, \d+ms stale\)$/);
    });

    describe("when the consumer skips the notification", () => {
      const flush = () => vi.advanceTimersByTimeAsync(0);

      it("lets a later AddTab notify after the first one was not sent", async () => {
        onInGameMessage.mockResolvedValueOnce(false); // Warframe was focused
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 5));
        await flush();
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
        expect(onInGameMessage).toHaveBeenCalledTimes(2);
      });

      it("keeps later AddTabs quiet after a sent notification", async () => {
        onInGameMessage.mockResolvedValueOnce(true);
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 5));
        await flush();
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
        expect(onInGameMessage).toHaveBeenCalledTimes(1);
      });

      it("keeps the new open mark when the tab was reopened before the answer", async () => {
        let resolveFirst: (sent: boolean) => void = () => undefined;
        onInGameMessage.mockReturnValueOnce(
          new Promise<boolean>((resolve) => {
            resolveFirst = resolve;
          }),
        );
        onInGameMessage.mockReturnValueOnce(Promise.resolve(true));
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
        hoisted.emitDbwinLine?.(tabClose("FDarkNight7659"));
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
        expect(onInGameMessage).toHaveBeenCalledTimes(2);

        resolveFirst(false); // the first, closed tab's answer arrives late
        await flush();
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
        expect(onInGameMessage).toHaveBeenCalledTimes(2);
      });

      it("survives a rejected handler", async () => {
        onInGameMessage.mockRejectedValueOnce(new Error("boom"));
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
        await flush();
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
        expect(onInGameMessage).toHaveBeenCalledTimes(1);
      });
    });

    describe("late file-only tab lines", () => {
      // The tracker learns the stamp-to-clock offset from the first stamped line, so a
      // fresh baseline makes later stamps read as how late they arrived.
      const baseline = () => fileCopy(FILLER, "1000.000");

      it("ignores a file-only AddTab that DBWIN's later RemoveTab already outdated", () => {
        baseline();
        vi.advanceTimersByTime(20_000);
        hoisted.emitDbwinLine?.(tabClose("FDarkNight7659"));
        fileCopy(tabOpen("FDarkNight7659"), "1005.000"); // 15 s late: opened before the close
        expect(onInGameMessage).not.toHaveBeenCalled();
        expect(
          hoisted.logInfo.mock.calls.filter(([t]) => /superseded/i.test(String(t))),
        ).toHaveLength(1);

        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659"));
        expect(onInGameMessage).toHaveBeenCalledTimes(1);
      });

      it("recovers a reopen that DBWIN suppressed when the missed RemoveTab turns up", () => {
        baseline();
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659")); // #1
        vi.advanceTimersByTime(5_000);
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659")); // #2, RemoveTab missed: looks open
        expect(onInGameMessage).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(15_000);
        fileCopy(tabOpen("FDarkNight7659"), "1000.500"); // #1 copy: paired
        expect(onInGameMessage).toHaveBeenCalledTimes(1);
        fileCopy(tabClose("FDarkNight7659"), "1002.000"); // file-only, before #2
        expect(onInGameMessage).toHaveBeenCalledTimes(2);
        expect(hoisted.logInfo).toHaveBeenLastCalledWith(
          expect.stringMatching(/from: DarkNight7659 \(via file, \d+ms stale\)$/),
        );
        fileCopy(tabOpen("FDarkNight7659"), "1005.000"); // #2 copy: paired
        expect(onInGameMessage).toHaveBeenCalledTimes(2);

        // The tab stays open and the recovery fires once.
        hoisted.emitDbwinLine?.(tabOpen("FDarkNight7659", 6));
        expect(onInGameMessage).toHaveBeenCalledTimes(2);
      });
    });
  });
});
