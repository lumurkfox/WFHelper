import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  trimWfcdCategory,
  WFCD_FEED_MAX_STRING,
  WFCD_FEED_ROW_LIMITS,
} from "../../config/shared/wfcdCategories";
import { verifyAndStoreWfcdCategory } from "../../services/wfcdFeedVerify";

const category = "Archwing";
const bundled = path.join(
  path.dirname(require.resolve("@wfcd/items")),
  "data",
  "json",
  "Archwing.json",
);
const trimmed = trimWfcdCategory(category, JSON.parse(fs.readFileSync(bundled, "utf8")));
if (!trimmed) throw new Error("Invalid bundled Archwing fixture");
const rows = trimmed.rows;
const { min, max } = WFCD_FEED_ROW_LIMITS.Archwing;

function download(items: unknown[]) {
  const hash = createHash("sha256").update(JSON.stringify(items)).digest("hex");
  const expected = { category, hash, count: items.length } as const;
  return { body: { ok: true, ...expected, rows: items }, expected };
}

const good = download(rows);
const { body, expected } = good;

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

  it("creates the cache directory and stores the exact hashed rows", () => {
    expect(
      verifyAndStoreWfcdCategory(JSON.stringify(body, null, 2), { ...expected, file }),
    ).toEqual({ ok: true });
    const bytes = fs.readFileSync(file);
    expect(bytes.toString()).toBe(JSON.stringify(rows));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(expected.hash);
  });

  it.each([
    ["bad JSON", { body: undefined, expected }],
    ["null body", { body: null, expected }],
    ["ok false", { body: { ...body, ok: false }, expected }],
    ["category mismatch", { body: { ...body, category: "Mods" }, expected }],
    ["hash mismatch", { body: { ...body, hash: "0".repeat(64) }, expected }],
    ["non-array rows", { body: { ...body, rows: {} }, expected }],
    ["count mismatch", { body, expected: { ...expected, count: rows.length + 1 } }],
    ["null row", download([...rows, null])],
    ["missing name", download([...rows, { uniqueName: "extra" }])],
    ["empty uniqueName", download([...rows, { name: "extra", uniqueName: "" }])],
    ["too few rows", download(rows.slice(0, min - 1))],
    ["too many rows", download(Array(max + 1).fill(rows[0]))],
    [
      "dropped row",
      download([...rows, { ...rows[0], name: "x".repeat(WFCD_FEED_MAX_STRING + 1) }]),
    ],
    ["SHA mismatch", { body: { ...body, rows: [...rows].reverse() }, expected }],
  ] as const)("preserves the cache on %s", (_, input) => {
    const text = JSON.stringify(input.body) ?? "{";
    const verify = () => verifyAndStoreWfcdCategory(text, { ...input.expected, file });
    const failure = { ok: false, reason: expect.any(String) };
    expect(verify()).toEqual(failure);
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "previous");
    expect(verify()).toEqual(failure);
    expect(fs.readFileSync(file, "utf8")).toBe("previous");
  });

  it("reports write errors without throwing", () => {
    expect(verifyAndStoreWfcdCategory(JSON.stringify(body), { ...expected, file: dir })).toEqual({
      ok: false,
      reason: expect.any(String),
    });
  });
});
