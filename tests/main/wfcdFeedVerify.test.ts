import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WFCD_FEED_ROW_LIMITS } from "../../config/shared/wfcdCategories";
import {
  getWfcdCategoryOverride,
  readWfcdItems,
  setWfcdCategoryOverride,
} from "../../services/bundledGameData";
import { verifyAndStoreWfcdCategory } from "../../services/wfcdFeedVerify";

const { min, max } = WFCD_FEED_ROW_LIMITS.Archwing;
const rows = Array.from({ length: min }, (_, i) => ({ uniqueName: String(i), name: "Odonata" }));

function download(input: string | Uint8Array<ArrayBuffer>) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const hash = createHash("sha256").update(bytes).digest("base64");
  return {
    bytes: bytes.buffer,
    expected: { category: "Archwing", hash, size: bytes.length },
  } as const;
}

const good = download(
  JSON.stringify([...rows.map((row) => ({ ...row, extra: true })), null], null, 2),
);

describe("verifyAndStoreWfcdCategory", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "wfcd-verify-"));
    file = path.join(dir, "feed", "Archwing.json");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("hashes raw bytes and stores trimmed rows with a dropped count", () => {
    expect(verifyAndStoreWfcdCategory(good.bytes, { ...good.expected, file })).toEqual({
      ok: true,
      count: min,
      dropped: 1,
    });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(rows);
  });

  it("drops rows without string names and writes an override the reader loads", () => {
    const input = download(
      JSON.stringify([...rows, { uniqueName: "/nameless" }, { uniqueName: "/numeric", name: 1 }]),
    );
    expect(verifyAndStoreWfcdCategory(input.bytes, { ...input.expected, file })).toEqual({
      ok: true,
      count: min,
      dropped: 2,
    });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(rows);

    const category = input.expected.category;
    const source = { file, version: "1.9999.0", publishedAt: null };
    setWfcdCategoryOverride(category, source);
    try {
      expect(readWfcdItems([category])).toEqual(rows);
      expect(getWfcdCategoryOverride(category)).toEqual(source);
    } finally {
      setWfcdCategoryOverride(category, null);
    }
  });

  it.each([
    ["SHA-256 mismatch", { ...good.expected, hash: download("[]").expected.hash }],
    ["Size mismatch", { ...good.expected, size: good.expected.size + 1 }],
  ] as const)("reports %s as a retryable mismatch and preserves the cache", (reason, expected) => {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "previous");
    expect(verifyAndStoreWfcdCategory(good.bytes, { ...expected, file })).toStrictEqual({
      ok: false,
      reason,
      mismatch: true,
    });
    expect(fs.readFileSync(file, "utf8")).toBe("previous");
  });

  it.each([
    ["invalid UTF-8", download(Uint8Array.of(0xff))],
    ["invalid JSON", download("{")],
    ["non-array rows", download("{}")],
    ["too few rows", download(JSON.stringify(rows.slice(1)))],
    ["too many rows", download(JSON.stringify(Array(max + 1).fill(rows[0])))],
  ] as const)("preserves the cache on %s", (_, input) => {
    const verify = () => verifyAndStoreWfcdCategory(input.bytes, { ...input.expected, file });
    const failure = { ok: false, reason: expect.any(String), permanent: true };
    expect(verify()).toEqual(failure);
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "previous");
    expect(verify()).toEqual(failure);
    expect(fs.readFileSync(file, "utf8")).toBe("previous");
  });

  it("reports write errors without marking them permanent", () => {
    expect(verifyAndStoreWfcdCategory(good.bytes, { ...good.expected, file: dir })).toStrictEqual({
      ok: false,
      reason: expect.any(String),
    });
  });

  it("reports directory creation errors without marking them permanent", () => {
    fs.writeFileSync(path.dirname(file), "blocked");
    expect(verifyAndStoreWfcdCategory(good.bytes, { ...good.expected, file })).toStrictEqual({
      ok: false,
      reason: expect.any(String),
    });
  });
});
