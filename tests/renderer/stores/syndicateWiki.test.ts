import { get } from "svelte/store";
import { afterEach, expect, it, vi } from "vitest";
import type { SyndicateWikiData } from "../../../config/shared/syndicateWikiTypes.js";

const data: SyndicateWikiData = { locale: "en", syndicates: [], vendors: [] };

async function setup() {
  vi.resetModules();
  const getSyndicateWiki = vi.fn<() => Promise<SyndicateWikiData>>().mockResolvedValue(data);
  const onItemDbUpdated = vi.fn((_callback: () => void) => () => {});
  const onSyndicateVendorsUpdated = vi.fn((_callback: () => void) => () => {});
  vi.stubGlobal("window", {
    api: { getSyndicateWiki, onItemDbUpdated, onSyndicateVendorsUpdated },
  });
  const store = await import("../../../src/stores/syndicateWiki.js");
  return { ...store, getSyndicateWiki, onItemDbUpdated, onSyndicateVendorsUpdated };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("loads and subscribes lazily, sharing the request and caching the result", async () => {
  const { syndicateWiki, ensureSyndicateWiki, getSyndicateWiki, onItemDbUpdated } = await setup();
  expect(get(syndicateWiki)).toEqual({ status: "idle", data: null, error: null });
  expect(getSyndicateWiki).not.toHaveBeenCalled();
  expect(onItemDbUpdated).not.toHaveBeenCalled();
  const first = ensureSyndicateWiki();
  expect(get(syndicateWiki)).toEqual({ status: "loading", data: null, error: null });
  expect(ensureSyndicateWiki()).toBe(first);
  await first;
  await ensureSyndicateWiki();
  expect(get(syndicateWiki)).toEqual({ status: "ready", data, error: null });
  expect(getSyndicateWiki).toHaveBeenCalledTimes(1);
  expect(onItemDbUpdated).toHaveBeenCalledTimes(1);
});

it("allows a retry and refreshes the cached locale on database updates", async () => {
  const { syndicateWiki, ensureSyndicateWiki, getSyndicateWiki, onItemDbUpdated } = await setup();
  getSyndicateWiki.mockRejectedValueOnce(new Error("offline"));
  await ensureSyndicateWiki();
  expect(get(syndicateWiki)).toEqual({ status: "error", data: null, error: "offline" });
  await ensureSyndicateWiki();
  expect(get(syndicateWiki)).toEqual({ status: "ready", data, error: null });
  const localized = { ...data, locale: "de" };
  getSyndicateWiki.mockResolvedValueOnce(localized);
  onItemDbUpdated.mock.calls[0][0]();
  await ensureSyndicateWiki();
  expect(get(syndicateWiki).data).toEqual(localized);
  expect(getSyndicateWiki).toHaveBeenCalledTimes(3);
  expect(onItemDbUpdated).toHaveBeenCalledTimes(1);
});

it("coalesces updates during a pull without publishing the obsolete response", async () => {
  const { syndicateWiki, ensureSyndicateWiki, getSyndicateWiki, onItemDbUpdated } = await setup();
  const locales: string[] = [];
  const stop = syndicateWiki.subscribe(({ data }) => {
    if (data) locales.push(data.locale);
  });
  const first = ensureSyndicateWiki();
  await Promise.resolve();
  getSyndicateWiki.mockResolvedValueOnce({ ...data, locale: "de" });
  const update = onItemDbUpdated.mock.calls[0][0];
  update();
  update();
  await first;
  stop();
  expect(locales).toEqual(["de"]);
  expect(getSyndicateWiki).toHaveBeenCalledTimes(2);
});

it("refreshes live vendor stock without leaving the ready state or dropping data on failure", async () => {
  const { syndicateWiki, ensureSyndicateWiki, getSyndicateWiki, onSyndicateVendorsUpdated } =
    await setup();
  const states: string[] = [];
  await ensureSyndicateWiki();
  const stop = syndicateWiki.subscribe(({ status }) => states.push(status));
  const live = { ...data, locale: "live" };
  getSyndicateWiki.mockResolvedValueOnce(live);
  onSyndicateVendorsUpdated.mock.calls[0][0]();
  await ensureSyndicateWiki();
  expect(get(syndicateWiki).data).toEqual(live);
  getSyndicateWiki.mockRejectedValueOnce(new Error("offline"));
  onSyndicateVendorsUpdated.mock.calls[0][0]();
  await ensureSyndicateWiki();
  stop();
  expect(get(syndicateWiki)).toEqual({ status: "ready", data: live, error: null });
  expect(states).not.toContain("loading");
  expect(states).not.toContain("error");
});
