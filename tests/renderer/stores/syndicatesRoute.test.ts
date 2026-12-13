import { get } from "svelte/store";
import { afterEach, expect, it, vi } from "vitest";

async function reload() {
  vi.resetModules();
  return import("../../../src/stores/syndicatesRoute.js");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("restores a detail and its cross-tab search position until Back", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const route = await reload();
  expect(get(route.openSyndicate)).toBeNull();
  route.showSyndicate("LibrarySyndicate", "sim", 312);
  expect(values.get("syndicates-open")).toBe("LibrarySyndicate");
  const restored = await reload();
  expect(get(restored.openSyndicate)).toBe("LibrarySyndicate");
  expect(restored.overviewPosition()).toEqual({ query: "sim", scrollTop: 312 });
  restored.showSyndicate(null);
  expect(values.size).toBe(0);
  expect(get((await reload()).openSyndicate)).toBeNull();
});

it("resolves only exact wiki tags, including syndicates without planner metadata", async () => {
  const { resolveSyndicate } = await reload();
  const entries = [{ tag: "LibrarySyndicate" }];
  expect(resolveSyndicate(entries, "LibrarySyndicate")).toBe(entries[0]);
  expect(resolveSyndicate(entries, "unknown")).toBeUndefined();
  expect(resolveSyndicate(entries, null)).toBeUndefined();
});

it("keeps the tag when the saved overview position is corrupt", async () => {
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => (key === "syndicates-open" ? "CetusSyndicate" : "{"),
  });
  const route = await reload();
  expect(get(route.openSyndicate)).toBe("CetusSyndicate");
  expect(route.overviewPosition()).toEqual({ query: "", scrollTop: 0 });
});

it("can still navigate without session storage", async () => {
  vi.stubGlobal("sessionStorage", undefined);
  const route = await reload();
  route.showSyndicate("LibrarySyndicate");
  expect(get(route.openSyndicate)).toBe("LibrarySyndicate");
  route.showSyndicate(null);
  expect(get(route.openSyndicate)).toBeNull();
});

it("remembers one section across navigation and falls back without replacing it", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const route = await reload();
  expect(get(route.syndicateSection)).toBe("overview");
  route.showSection("vendor");
  route.showSyndicate(null);
  expect(values.get("syndicates-section")).toBe("vendor");
  const restored = await reload();
  expect(restored.resolveSection(["overview", "ranks"])).toBe("overview");
  expect(restored.resolveSection(["overview", "ranks", "vendor"])).toBe("vendor");
  restored.showSection("offerings");
  expect(restored.resolveSection(["overview", "ranks"])).toBe("overview");
  expect(get((await reload()).syndicateSection)).toBe("offerings");
});

it("ignores invalid saved sections and handles unavailable storage", async () => {
  vi.stubGlobal("sessionStorage", { getItem: () => "bad" });
  expect(get((await reload()).syndicateSection)).toBe("overview");
  vi.stubGlobal("sessionStorage", undefined);
  const route = await reload();
  route.showSection("ranks");
  expect(route.resolveSection(["overview", "ranks"], get(route.syndicateSection))).toBe("ranks");
});
