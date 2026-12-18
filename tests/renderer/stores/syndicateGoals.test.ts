import { get } from "svelte/store";
import { afterEach, expect, it, vi } from "vitest";

const KEY = "wf_syndicate_goals_v1";

type Listener = (event: { key: string | null }) => void;

/** One window's view of the shared storage; `change` is what another window's
 *  write looks like from here: new stored text, then a storage event. */
async function setup(initial?: string) {
  const mem = new Map<string, string>();
  if (initial !== undefined) mem.set(KEY, initial);
  const listeners: Listener[] = [];
  const setItem = vi.fn((k: string, v: string) => void mem.set(k, v));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem,
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: Listener) => {
      if (type === "storage") listeners.push(listener);
    },
  });
  vi.resetModules();
  const mod = await import("../../../src/stores/syndicateGoals.js");
  const change = (key: string | null, stored?: string) => {
    if (stored !== undefined) mem.set(KEY, stored);
    for (const listener of listeners) listener({ key });
  };
  return { ...mod, change, setItem };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("picks up a goal saved by another window, without writing it back", async () => {
  const { syndicateGoals, change, setItem } = await setup(JSON.stringify({ SteelMeridian: 3 }));
  expect(get(syndicateGoals)).toEqual({ SteelMeridian: 3 });
  change(KEY, JSON.stringify({ SteelMeridian: 3, CetusSyndicate: 4.4 }));
  expect(get(syndicateGoals)).toEqual({ SteelMeridian: 3, CetusSyndicate: 4 });
  expect(setItem).not.toHaveBeenCalled();
});

it("follows a cleared key and a full storage clear", async () => {
  const { syndicateGoals, change } = await setup(JSON.stringify({ SteelMeridian: 3 }));
  change(KEY, JSON.stringify({}));
  expect(get(syndicateGoals)).toEqual({});
  change(null, JSON.stringify({ RedVeilSyndicate: 2 }));
  expect(get(syndicateGoals)).toEqual({ RedVeilSyndicate: 2 });
});

it("ignores other keys and falls back to empty on unreadable text", async () => {
  const { syndicateGoals, change } = await setup(JSON.stringify({ SteelMeridian: 3 }));
  change("something-else", JSON.stringify({ Other: 1 }));
  expect(get(syndicateGoals)).toEqual({ SteelMeridian: 3 });
  change(KEY, "{not json");
  expect(get(syndicateGoals)).toEqual({});
});
