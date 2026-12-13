import { describe, expect, it, vi } from "vitest";

vi.mock(
  "../../services/win32Process",
  async () => (await import("./win32MemoryFake")).win32ProcessMock,
);

import { readGameAuthzWin } from "../../services/gameMemoryWin";
import { createWin32Fake } from "./win32MemoryFake";

const ACCOUNT_ID = "0123456789abcdef01234567";
const AUTHZ = `?accountId=${ACCOUNT_ID}&nonce=1712345678901`;

function region(text = ""): Buffer {
  const bytes = Buffer.alloc(128);
  bytes.write(text, "latin1");
  return bytes;
}

describe("Windows game-memory scan", () => {
  it("continues to a singleton after an oversized read report", async () => {
    const { api } = createWin32Fake([
      {
        pid: 42,
        regions: [
          { base: 0n, contents: region(), reportedBytes: 9n * 1024n * 1024n * 1024n },
          { base: 128n, contents: region(AUTHZ) },
        ],
      },
    ]);

    await expect(readGameAuthzWin(api as never)).resolves.toEqual({
      authz: AUTHZ,
      reason: "ok-1x",
    });
  });

  it("uses bytes returned with a partial-copy failure", async () => {
    const { api } = createWin32Fake([
      { pid: 42, regions: [{ base: 0n, contents: region(AUTHZ), failed: true }] },
    ]);

    await expect(readGameAuthzWin(api as never)).resolves.toEqual({
      authz: AUTHZ,
      reason: "ok-1x",
    });
  });

  it("scans every matching Warframe process", async () => {
    const { api } = createWin32Fake([
      { pid: 41, regions: [{ base: 0n, contents: region("?accountId=invalid") }] },
      { pid: 42, regions: [{ base: 0n, contents: region(AUTHZ) }] },
    ]);

    await expect(readGameAuthzWin(api as never)).resolves.toEqual({
      authz: AUTHZ,
      reason: "ok-1x",
    });
  });

  it("reads the auth from the login response when no request query is left", async () => {
    const nonce = "4294967296123456789";
    const login =
      `{"Nonce":${nonce},"BuildLabel":"2026.12.08.23.26/abc","pad":"${"x".repeat(700)}",` +
      `"id":"${ACCOUNT_ID}","TwitchAuthToken":"t"}`;
    const contents = Buffer.alloc(8 * 1024 * 1024);
    // Straddles the first 4 MiB chunk, so the id is only in the second.
    contents.write(login, 4 * 1024 * 1024 - 300, "latin1");
    const { api } = createWin32Fake([
      { pid: 42, regions: [{ base: 0x10000n, contents, type: 0x20000 }] },
    ]);

    await expect(readGameAuthzWin(api as never)).resolves.toEqual({
      authz: `?accountId=${ACCOUNT_ID}&nonce=${nonce}`,
      reason: "ok-1x",
    });
  });
});

it("drains every pending read and refuses further scans after stop", async () => {
  vi.resetModules();
  const scans = await import("../../services/gameMemoryWin");
  const { api } = createWin32Fake([
    {
      pid: 42,
      regions: [
        { base: 0n, contents: region(AUTHZ) },
        { base: 128n, contents: region() },
      ],
    },
  ]);
  const read = api.ReadProcessMemory.async;
  const complete = read.getMockImplementation()!;
  read.mockImplementation(() => {});
  const pending = [scans.readGameAuthzWin(api as never), scans.readGameAuthzWin(api as never)];
  expect(read).toHaveBeenCalledTimes(2);
  const drained = vi.fn();
  const stop = scans.stopGameMemoryScans().then(drained);
  complete(...read.mock.calls[0]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(drained).not.toHaveBeenCalled();
  complete(...read.mock.calls[1]);
  await stop;
  const miss = { authz: null, reason: "process-not-found" };
  await expect(Promise.all(pending)).resolves.toEqual([miss, miss]);
  await expect(scans.readGameAuthzWin(api as never)).resolves.toEqual(miss);
  expect(read).toHaveBeenCalledTimes(2);
  expect(api.CloseHandle).toHaveBeenCalledTimes(2);
});
