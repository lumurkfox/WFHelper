import { statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import type { SyndicateWikiData } from "../../../config/shared/syndicateWikiTypes";
import { SYNDICATE_SIGIL_URLS, syndicateSigilUrl } from "../../../src/lib/assetUrls";

it("maps every wiki tag to its own bundled sigil", async () => {
  // Keep main-process dependencies out of the renderer's TypeScript project.
  const { getSyndicateWiki } = await vi.importActual<{ getSyndicateWiki(): SyndicateWikiData }>(
    "../../../services/syndicateWiki",
  );
  const tags = getSyndicateWiki().syndicates.map(({ tag }) => tag);
  expect(Object.keys(SYNDICATE_SIGIL_URLS).sort()).toEqual(tags.sort());
  for (const tag of tags) {
    const file = resolve("assets/syndicates", tag + ".png");
    expect(syndicateSigilUrl(tag)).toBe(pathToFileURL(file).href);
  }
});

it("has a local file for each sigil URL", () => {
  for (const url of Object.values(SYNDICATE_SIGIL_URLS)) {
    expect(statSync(new URL(url)).isFile()).toBe(true);
  }
});

it("falls back to a monogram for unknown tags", () => {
  expect(syndicateSigilUrl("RadioLegionSyndicate")).toBeNull();
  expect(syndicateSigilUrl("constructor")).toBeNull();
});
