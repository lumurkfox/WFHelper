import { afterEach, describe, expect, it, vi } from "vitest";

const rest = vi.fn(async () => {});

vi.mock(
  "../../services/win32Process",
  async () => (await import("./win32MemoryFake")).win32ProcessMock,
);
vi.mock("../../services/scanPace", () => ({ createScanPacer: () => ({ rest }) }));

import { readGameInventory } from "../../services/gameMemoryInventory";
import * as linux from "../../services/gameMemoryAuthz";
import * as windows from "../../services/gameMemoryWin";
import { createWin32Fake } from "./win32MemoryFake";

const MEM_PRIVATE = 0x20000;
const { readGameAuthzWin, scanGameMemoryWin: scanWin } = windows;

describe("Windows game-memory scan pacing", () => {
  afterEach(() => {
    rest.mockClear();
    vi.restoreAllMocks();
  });

  it("lets the pacer rest after every region it reads", async () => {
    const regions = [0n, 256n, 512n].map((base) => ({ base, contents: Buffer.alloc(128) }));
    const { api } = createWin32Fake([{ pid: 42, regions }]);

    await readGameAuthzWin(api);

    expect(rest.mock.calls.length).toBeGreaterThanOrEqual(regions.length);
  });

  it("never rests during the mission-reward inventory read", async () => {
    const regions = [0n, 256n, 512n].map((base) => ({
      base,
      contents: Buffer.alloc(128),
      type: MEM_PRIVATE,
    }));
    const { api } = createWin32Fake([{ pid: 42, regions }]);
    // readGameInventory loads the real Win32 api; hand its scan the fake instead.
    vi.spyOn(windows, "scanGameMemoryWin").mockImplementation((visitor, include, _api, options) =>
      scanWin(visitor, include, api, options),
    );
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");

    const read = await readGameInventory();

    expect(read.regions).toBeGreaterThanOrEqual(regions.length);
    expect(rest).not.toHaveBeenCalled();
  });

  it("reads the Linux mission-reward inventory unpaced too", async () => {
    const scan = vi
      .spyOn(linux, "scanGameMemoryLinux")
      .mockResolvedValue({ failure: "process-not-found", regions: 0, bytes: 0 });
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");

    await readGameInventory();

    expect(scan).toHaveBeenCalledWith(expect.anything(), { paced: false });
  });
});
