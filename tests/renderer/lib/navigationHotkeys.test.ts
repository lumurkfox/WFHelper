import { describe, expect, it, vi } from "vitest";

import {
  NAVIGATION_SECTIONS,
  captureHotkeyFromEvent,
  isTypingTarget,
  matchesHotkeyEvent,
  sanitizeNavigationHotkeys,
  subtabsForView,
} from "../../../src/lib/navigationHotkeys.js";
import { SIDEBAR_VIEW_ORDER } from "../../../src/lib/viewRegistry.js";

function keyEvent(overrides: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...overrides,
  } as KeyboardEvent;
}

describe("NAVIGATION_SECTIONS", () => {
  it("covers every sidebar view and expected subtab shapes", () => {
    expect(NAVIGATION_SECTIONS.map((s) => s.view)).toEqual([...SIDEBAR_VIEW_ORDER]);
    expect(subtabsForView("dashboard")).toEqual([]);
    expect(subtabsForView("analytics")).toEqual([]);
    expect(subtabsForView("wiki")).toEqual([]);
    expect(subtabsForView("relics").some((s) => s.key === "Neo")).toBe(true);
    expect(subtabsForView("market").some((s) => s.key === "browse")).toBe(true);
  });
});

describe("captureHotkeyFromEvent & matchesHotkeyEvent", () => {
  it("ignores Escape, bare modifiers, and bare Tab", () => {
    expect(captureHotkeyFromEvent(keyEvent({ key: "Escape" }))).toBeNull();
    expect(captureHotkeyFromEvent(keyEvent({ key: "Control", ctrlKey: true }))).toBeNull();
    expect(captureHotkeyFromEvent(keyEvent({ key: "Shift", shiftKey: true }))).toBeNull();
    expect(captureHotkeyFromEvent(keyEvent({ key: "Tab" }))).toBeNull();
  });

  it("captures normalized combinations and matches them accurately", () => {
    const combo = captureHotkeyFromEvent(keyEvent({ key: "r", ctrlKey: true, shiftKey: true }));
    expect(combo).toBe("Ctrl+Shift+R");
    expect(matchesHotkeyEvent(combo!, keyEvent({ key: "R", ctrlKey: true, shiftKey: true }))).toBe(
      true,
    );
    expect(matchesHotkeyEvent(combo!, keyEvent({ key: "r", ctrlKey: true }))).toBe(false);
    expect(matchesHotkeyEvent("Alt+ArrowUp", keyEvent({ key: "ArrowUp", altKey: true }))).toBe(
      true,
    );
    expect(matchesHotkeyEvent("Ctrl+Space", keyEvent({ key: " ", ctrlKey: true }))).toBe(true);
  });
});

describe("isTypingTarget", () => {
  it("detects form fields and ignores non-HTML targets", () => {
    expect(isTypingTarget(null)).toBe(false);
    class FakeHTMLElement {
      closest(_sel: string): unknown {
        return null;
      }
    }
    vi.stubGlobal("HTMLElement", FakeHTMLElement);
    try {
      const fakeInput = new FakeHTMLElement();
      fakeInput.closest = () => fakeInput;
      expect(isTypingTarget(fakeInput as unknown as EventTarget)).toBe(true);
      const fakeDiv = new FakeHTMLElement();
      expect(isTypingTarget(fakeDiv as unknown as EventTarget)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("sanitizeNavigationHotkeys", () => {
  it("drops unknown views, resets invalid subtabs, and keeps valid bindings", () => {
    const result = sanitizeNavigationHotkeys([
      { id: "a", view: "relics", subtab: "Neo", hotkey: "Ctrl+1" },
      { id: "b", view: "dashboard", subtab: "bogus", hotkey: "Ctrl+2" },
      { id: "c", view: "unknown", subtab: "", hotkey: "Ctrl+3" },
      null,
    ]);
    expect(result).toEqual([
      { id: "a", view: "relics", subtab: "Neo", hotkey: "Ctrl+1" },
      { id: "b", view: "dashboard", subtab: "", hotkey: "Ctrl+2" },
    ]);
  });
});
