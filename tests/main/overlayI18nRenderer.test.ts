import fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

interface OverlayI18nApi {
  load: (fetchMessages: () => Promise<unknown>) => Promise<boolean>;
  apply: (next: unknown) => boolean;
  t: (key: string) => string;
}

function loadRendererHelper() {
  const node = {
    textContent: "English default",
    title: "English title",
    getAttribute: (name: string) => (name === "data-i18n" ? "test.label" : "test.title"),
  };
  const document = {
    documentElement: { lang: "en" },
    querySelectorAll: (selector: string) =>
      selector === "[data-i18n]" || selector === "[data-i18n-title]" ? [node] : [],
  };
  const window = {} as { overlayI18n?: OverlayI18nApi };
  const source = fs.readFileSync(path.resolve(__dirname, "../../renderer/overlay-i18n.js"), "utf8");

  runInNewContext(source, { document, Promise, Set, String, setTimeout, clearTimeout, window });
  return { api: window.overlayI18n!, document, node };
}

describe("overlay renderer messages", () => {
  it("shows localized need badges with the pushed squad size and freshness note", () => {
    const badges: { textContent: string; title: string }[] = [];
    const node = () => ({
      dataset: {},
      classList: { add: vi.fn() },
      appendChild(child: { className?: string; textContent: string; title: string }) {
        if (child.className?.includes("plan-need-tag")) badges.push(child);
      },
    });
    const source = fs.readFileSync(path.resolve(__dirname, "../../renderer/overlay.js"), "utf8");
    runInNewContext(source + "\nplannerPayload = payload; renderPlannerCards();", {
      URLSearchParams,
      window: {
        location: { search: "?mode=planner" },
        overlayI18n: {
          t: (key: string, params?: { n: number }) => (params ? key + " " + params.n : key),
        },
      },
      document: { addEventListener: vi.fn(), createElement: node, getElementById: node },
      payload: {
        squadSize: 2,
        rows: [
          { needLevel: "vaultOnly", needChanceText: "75%" },
          { needLevel: "farmable", needChanceText: "50%", relicNeedsVarziaUnknown: true },
          { needLevel: null, needChanceText: null },
        ],
      },
    });
    expect(badges).toMatchObject([
      {
        textContent: "relics.need.vaultOnly · 75%",
        title: "relics.need.tooltip 2 relics.need.overlayStale",
      },
      {
        textContent: "relics.need.farmable · 50%",
        title: "relics.need.tooltip 2 relics.need.overlayStale relics.need.varziaUnknown",
      },
    ]);
  });

  // Callers gate their first paint on this resolving true, so a false here is
  // an overlay that never opens.
  it("still lets the overlay open when loading messages fails", async () => {
    const { api, node } = loadRendererHelper();

    await expect(api.load(() => Promise.reject(new Error("unavailable")))).resolves.toBe(true);
    expect(node.textContent).toBe("English default");
    expect(node.title).toBe("English title");
  });

  it("still lets the overlay open when the pull never answers", async () => {
    vi.useFakeTimers();
    try {
      const { api } = loadRendererHelper();
      const loaded = api.load(() => new Promise(() => {}));
      await vi.advanceTimersByTimeAsync(5000);
      await expect(loaded).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a slow pull overwrite a language change that already landed", async () => {
    const { api, node } = loadRendererHelper();
    let release: (value: unknown) => void = () => {};
    const slow = new Promise((resolve) => (release = resolve));

    const loaded = api.load(() => slow);
    api.apply({ locale: "de", messages: { "test.label": "Deutsch", "test.title": "Titel" } });
    expect(node.textContent).toBe("Deutsch");

    release({ locale: "en", messages: { "test.label": "English", "test.title": "Title" } });
    await loaded;
    expect(node.textContent).toBe("Deutsch");
  });

  it("applies a localized bundle and its locale", async () => {
    const { api, document, node } = loadRendererHelper();

    await expect(
      api.load(() =>
        Promise.resolve({
          locale: "de",
          messages: { "test.label": "Deutsch", "test.title": "Deutscher Titel" },
        }),
      ),
    ).resolves.toBe(true);
    expect(node.textContent).toBe("Deutsch");
    expect(node.title).toBe("Deutscher Titel");
    expect(document.documentElement.lang).toBe("de");
    expect(api.t("test.label")).toBe("Deutsch");
  });
});
