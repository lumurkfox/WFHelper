import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: () => "/tmp",
    isPackaged: false,
  },
}));

import {
  fileContainsMarker,
  nextHelperPollDelayMs,
  shouldRetryAfterGameLogin,
} from "../../services/apiHelperRunner";

describe("nextHelperPollDelayMs", () => {
  const INTERVAL = 600_000;

  it("keeps the full cooldown after a successful run", () => {
    expect(nextHelperPollDelayMs(true, null, INTERVAL)).toBe(INTERVAL);
  });

  it("retries fast when the run never reached the API", () => {
    expect(nextHelperPollDelayMs(false, "game-not-running", INTERVAL)).toBe(90_000);
    expect(nextHelperPollDelayMs(false, "access-denied", INTERVAL)).toBe(90_000);
    expect(nextHelperPollDelayMs(false, "not-logged-in", INTERVAL)).toBe(90_000);
  });

  it("keeps the cooldown for failures that did touch the API", () => {
    expect(nextHelperPollDelayMs(false, "api-failed", INTERVAL)).toBe(INTERVAL);
    expect(nextHelperPollDelayMs(false, "error", INTERVAL)).toBe(INTERVAL);
    expect(nextHelperPollDelayMs(false, null, INTERVAL)).toBe(INTERVAL);
  });

  it("keeps the cooldown for the persistent token-not-found state", () => {
    expect(nextHelperPollDelayMs(false, "token-not-found", INTERVAL)).toBe(INTERVAL);
  });

  it("backs off repeated not-logged-in scans up to ten minutes", () => {
    const waits = [1, 2, 3, 4, 5, 9].map((streak) =>
      nextHelperPollDelayMs(false, "not-logged-in", INTERVAL, streak),
    );
    expect(waits).toEqual([90_000, 180_000, 360_000, 600_000, 600_000, 600_000]);
    expect(nextHelperPollDelayMs(false, "not-logged-in", INTERVAL, 0)).toBe(90_000);
  });

  it("keeps the flat fast retry for failures that never scan", () => {
    expect(nextHelperPollDelayMs(false, "game-not-running", INTERVAL, 4)).toBe(90_000);
    expect(nextHelperPollDelayMs(false, "access-denied", INTERVAL, 4)).toBe(90_000);
  });

  it("never retries slower than the configured interval", () => {
    expect(nextHelperPollDelayMs(false, "not-logged-in", 30_000)).toBe(30_000);
    expect(nextHelperPollDelayMs(false, "not-logged-in", 120_000, 3)).toBe(120_000);
  });
});

describe("shouldRetryAfterGameLogin", () => {
  it("retries only failures that a completed login can resolve", () => {
    expect(shouldRetryAfterGameLogin(false, null, null)).toBe(true);
    expect(shouldRetryAfterGameLogin(false, false, "game-not-running")).toBe(true);
    expect(shouldRetryAfterGameLogin(false, false, "not-logged-in")).toBe(true);
    expect(shouldRetryAfterGameLogin(false, false, "token-not-found")).toBe(true);
    expect(shouldRetryAfterGameLogin(false, false, "api-failed")).toBe(false);
    expect(shouldRetryAfterGameLogin(false, false, "access-denied")).toBe(false);
    expect(shouldRetryAfterGameLogin(false, true, null)).toBe(false);
  });

  it("queues behind an in-flight poll and rechecks its result", () => {
    expect(shouldRetryAfterGameLogin(true, true, null)).toBe(true);
    expect(shouldRetryAfterGameLogin(false, true, null)).toBe(false);
  });
});

describe("fileContainsMarker", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-eelog-"));
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const write = (name: string, content: string): string => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, content);
    return p;
  };

  it("finds the login marker", async () => {
    const p = write("login.log", "boot\nSys [Info]: Logging in as GKAlbe\nmore\n");
    expect(await fileContainsMarker(p, "Logging in as ")).toBe(true);
  });

  it("returns false when the marker is absent", async () => {
    const p = write("nologin.log", "boot\nstill at the login screen\n");
    expect(await fileContainsMarker(p, "Logging in as ")).toBe(false);
  });

  it("returns false for a missing file", async () => {
    expect(await fileContainsMarker(path.join(dir, "nope.log"), "x")).toBe(false);
  });

  it("finds a marker that straddles a chunk boundary", async () => {
    const p = write("boundary.log", "abcdeMARKERfghij");
    expect(await fileContainsMarker(p, "MARKER", 8)).toBe(true);
  });
});
