import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetTempPrefixesForTest, isWarframeExePath } from "../../services/win32Process";

const standIn = (): string =>
  path.win32.join(os.tmpdir(), "wfhelper-dbwin-abc", "Warframe.x64.exe");

afterEach(() => {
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

  it("lets a test instance see its own stand-in", () => {
    vi.stubEnv("WFHELPER_USER_DATA", path.join(os.tmpdir(), "user-data"));
    expect(isWarframeExePath(standIn())).toBe(true);
  });
});
