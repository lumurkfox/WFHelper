import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

describe("placeholder icon audit", () => {
  beforeEach(() => {
    vi.stubEnv("DEV", true);
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("clears a reported placeholder icon", async () => {
    const { clearPlaceholderIcon, placeholderIcons, reportPlaceholderIcon } =
      await import("../../../src/stores/devMode.js");

    reportPlaceholderIcon("Forma");
    expect(get(placeholderIcons).has("Forma")).toBe(true);

    clearPlaceholderIcon("Forma");
    expect(get(placeholderIcons).has("Forma")).toBe(false);
  });

  it("keeps the same set without notifying subscribers when the name is absent", async () => {
    const { clearPlaceholderIcon, placeholderIcons } =
      await import("../../../src/stores/devMode.js");
    const current = get(placeholderIcons);
    const subscriber = vi.fn();
    const unsubscribe = placeholderIcons.subscribe(subscriber);
    subscriber.mockClear();

    clearPlaceholderIcon("Forma");
    unsubscribe();

    expect(get(placeholderIcons)).toBe(current);
    expect(subscriber).not.toHaveBeenCalled();
  });
});
