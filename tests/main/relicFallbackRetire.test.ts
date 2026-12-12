import fs from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

it("requests a coalesced rebuild when the WFCD feed retires the relic fallback", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "main.ts"), "utf8");
  const body = source.match(/^function onWfcdFeedLiveChanged[^\n]*\{\r?\n([\s\S]*?)^}\r?$/m)?.[1];

  expect(body).toMatch(
    /else if \(relicDataUpdate\.retireRelicDataUpdates\(\)\) \{\s*gameDataRebuild\.request\(/,
  );
  expect(body).not.toMatch(/onRelicDataUpdated\s*\(/);
  expect(body).toContain("startRelicDataUpdates(onRelicDataUpdated)");
});
