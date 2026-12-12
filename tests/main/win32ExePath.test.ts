import fs from "node:fs";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetTempPrefixesForTest, isWarframeExePath } from "../../services/win32Process";

// A fixed Windows temp folder, so the rule reads the same on every host OS.
const SHORT_TEMP = "C:\\Users\\PLAYER~1\\AppData\\Local\\Temp";
const LONG_TEMP = "C:\\Users\\Player\\AppData\\Local\\Temp";
const standIn = (dir = SHORT_TEMP): string => `${dir}\\wfhelper-dbwin-abc\\Warframe.x64.exe`;

beforeEach(() => {
  __resetTempPrefixesForTest();
  vi.spyOn(os, "tmpdir").mockReturnValue(SHORT_TEMP);
  vi.spyOn(fs.realpathSync, "native").mockReturnValue(LONG_TEMP);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetTempPrefixesForTest();
});

describe("isWarframeExePath", () => {
  it("takes the game wherever it is installed", () => {
    vi.stubEnv("WFHELPER_USER_DATA", "");
    expect(isWarframeExePath("D:\\Steam\\steamapps\\common\\Warframe\\Warframe.x64.exe")).toBe(
      true,
    );
    expect(
      isWarframeExePath(
        "C:\\Users\\P\\AppData\\Local\\Warframe\\Downloaded\\Public\\WARFRAME.X64.EXE",
      ),
    ).toBe(true);
  });

  it("rejects other programs and missing paths", () => {
    expect(isWarframeExePath("C:\\Games\\NotWarframe.x64.exe.bak")).toBe(false);
    expect(isWarframeExePath("C:\\Games\\Launcher.exe")).toBe(false);
    expect(isWarframeExePath(null)).toBe(false);
  });

  it("ignores a test stand-in in the temp folder outside a test instance", () => {
    vi.stubEnv("WFHELPER_USER_DATA", "");
    expect(isWarframeExePath(standIn())).toBe(false);
    expect(isWarframeExePath(standIn().toUpperCase())).toBe(false);
  });

  it("ignores a stand-in under the resolved spelling of the temp folder", () => {
    vi.stubEnv("WFHELPER_USER_DATA", "");
    expect(isWarframeExePath(standIn(LONG_TEMP))).toBe(false);
    expect(isWarframeExePath(standIn(`${LONG_TEMP}\\`))).toBe(false);
  });

  it("still ignores a stand-in when the temp folder cannot be resolved", () => {
    vi.spyOn(fs.realpathSync, "native").mockImplementation(() => {
      throw new Error("ENOENT");
    });
    vi.stubEnv("WFHELPER_USER_DATA", "");
    expect(isWarframeExePath(standIn())).toBe(false);
  });

  it("does not take a sibling folder of the temp folder for the temp folder", () => {
    vi.stubEnv("WFHELPER_USER_DATA", "");
    expect(isWarframeExePath(standIn(`${LONG_TEMP}-games`))).toBe(true);
  });

  it("lets a test instance see its own stand-in", () => {
    vi.stubEnv("WFHELPER_USER_DATA", `${SHORT_TEMP}\\user-data`);
    expect(isWarframeExePath(standIn())).toBe(true);
  });
});
