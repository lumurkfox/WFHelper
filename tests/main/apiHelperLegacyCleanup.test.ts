import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  userData: "",
  info: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => h.userData, isPackaged: false },
}));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: h.info, warn: h.warn, error: vi.fn() }),
}));
vi.mock("../../services/gameMemoryWin", () => ({ readGameAuthzWin: vi.fn() }));
vi.mock("../../services/warframeStatus", () => ({
  getWarframeProcessState: () => null,
  isWarframeRunningCached: () => null,
}));

h.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-helper-legacy-"));
const helperDir = path.join(h.userData, "api-helper");
const LEGACY = [
  path.join(helperDir, "warframe-api-helper.exe"),
  path.join(helperDir, "warframe-api-helper.exe.tmp"),
  path.join(helperDir, "warframe-api-helper"),
  path.join(helperDir, "warframe-api-helper.tmp"),
  path.join(h.userData, "setup-preferences.json"),
];
const INVENTORY = path.join(helperDir, "inventory.json");
const OTHER = path.join(h.userData, "settings.json");

beforeEach(() => {
  vi.clearAllMocks();
  fs.rmSync(h.userData, { recursive: true, force: true });
  fs.mkdirSync(helperDir, { recursive: true });
  for (const file of [...LEGACY, INVENTORY, OTHER]) fs.writeFileSync(file, "x");
});

afterAll(() => {
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe("removeLegacyHelperFiles", () => {
  it("removes the legacy helper files, keeps everything else, and is safe to repeat", async () => {
    const { removeLegacyHelperFiles } = await import("../../services/apiHelperRunner");

    removeLegacyHelperFiles();

    for (const file of LEGACY) expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(INVENTORY)).toBe(true);
    expect(fs.existsSync(OTHER)).toBe(true);
    expect(fs.existsSync(helperDir)).toBe(true);
    expect(h.info).toHaveBeenCalledTimes(1);
    expect(String(h.info.mock.calls[0][0])).toContain("warframe-api-helper.exe");
    expect(String(h.info.mock.calls[0][0])).toContain("setup-preferences.json");

    h.info.mockClear();
    expect(() => removeLegacyHelperFiles()).not.toThrow();
    expect(h.info).not.toHaveBeenCalled();
    expect(h.warn).not.toHaveBeenCalled();
    expect(fs.existsSync(INVENTORY)).toBe(true);
  });
});
