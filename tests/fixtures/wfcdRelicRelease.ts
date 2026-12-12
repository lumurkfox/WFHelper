import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { WFCD_FEED_CATEGORIES } from "../../config/shared/wfcdCategories";

function fileEntry(name: string, bytes: Buffer) {
  return { name, hash: createHash("sha256").update(bytes).digest("base64"), size: bytes.length };
}

export function wfcdRelicRelease(version: string, relic: unknown, bundledVersion?: string) {
  const root = path.join(process.cwd(), "node_modules", "@wfcd", "items");
  const bundled: string =
    bundledVersion ?? JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const relicPath = "/data/json/Relics.json";
  const rows: unknown[] = JSON.parse(fs.readFileSync(path.join(root, relicPath), "utf8"));
  rows.push(relic);
  const files = WFCD_FEED_CATEGORIES.map((category) => {
    const name = `/data/json/${category}.json`;
    return fileEntry(name, fs.readFileSync(path.join(root, name)));
  });
  // Match the exact bytes served by the scenario.
  const updated = fileEntry(relicPath, Buffer.from(JSON.stringify(rows)));
  const api = "https://data.jsdelivr.com/v1/packages/npm/@wfcd/items";
  return new Map<string, unknown>([
    [`${api}/resolved?specifier=${bundled.split(".")[0]}`, { version }],
    [`${api}@${bundled}?structure=flat`, { files }],
    [
      `${api}@${version}?structure=flat`,
      { files: files.map((file) => (file.name === relicPath ? updated : file)) },
    ],
    [`https://cdn.jsdelivr.net/npm/@wfcd/items@${version}${relicPath}`, rows],
  ]);
}
