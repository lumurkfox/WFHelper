import { describe, expect, it } from "vitest";

import {
  hasRelicDropData,
  isRelicRefinementName,
  isRelicVaulted,
} from "../../services/relicVaulting";

const drop = [{ location: "Void/Hepit", chance: 0.1 }] as never;

describe("isRelicVaulted", () => {
  it("vaults a relic that drops nowhere, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: [] } as never, true)).toBe(true);
    expect(isRelicVaulted({ vaulted: true } as never, true)).toBe(true);
    // Lith C15 after the Tau update: flagged unvaulted, gone from every drop table.
    expect(isRelicVaulted({ vaulted: false } as never, true)).toBe(true);
    expect(isRelicVaulted({ vaulted: false, drops: [] } as never, true)).toBe(true);
    expect(isRelicVaulted({ dropCount: 0 } as never, true)).toBe(true);
  });

  it("keeps a relic that still drops unvaulted, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: drop } as never, true)).toBe(false);
    expect(isRelicVaulted({ vaulted: false, drops: drop } as never, true)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 3 } as never, true)).toBe(false);
  });

  it("prefers a downloaded row's dropCount to the bundled drop list", () => {
    expect(isRelicVaulted({ dropCount: 0, drops: drop } as never, true)).toBe(true);
    expect(isRelicVaulted({ dropCount: 2, drops: [] } as never, true)).toBe(false);
  });

  it("falls back to the flag when the source carries no drop data", () => {
    expect(isRelicVaulted({ vaulted: true } as never, false)).toBe(true);
    expect(isRelicVaulted({ vaulted: false } as never, false)).toBe(false);
    expect(isRelicVaulted({} as never, false)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 0 } as never, false)).toBe(true);
    expect(isRelicVaulted({ vaulted: false, drops: [] } as never, false)).toBe(false);
    // A row's own drops still win over its flag.
    expect(isRelicVaulted({ vaulted: true, drops: drop } as never, false)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 2 } as never, false)).toBe(false);
  });
});

describe("hasRelicDropData", () => {
  const refinement = (extra: object) => ({ name: "Lith A1 Intact", ...extra });

  it("is false for no relics and for relics that all drop nowhere", () => {
    expect(hasRelicDropData([])).toBe(false);
    expect(
      hasRelicDropData([
        refinement({ dropCount: 0 }),
        refinement({ drops: [] }),
        refinement({}),
      ] as never),
    ).toBe(false);
  });

  it("is true once any relic drops", () => {
    expect(
      hasRelicDropData([refinement({ dropCount: 0 }), refinement({ drops: drop })] as never),
    ).toBe(true);
  });

  it("counts both dropCount and the drop list", () => {
    expect(hasRelicDropData([refinement({ dropCount: 2 })] as never)).toBe(true);
    expect(hasRelicDropData([refinement({ drops: drop })] as never)).toBe(true);
    // dropCount wins over the bundled list, as in isRelicVaulted.
    expect(hasRelicDropData([refinement({ dropCount: 0, drops: drop })] as never)).toBe(false);
  });

  it("ignores drops on rows that are not relic refinements", () => {
    expect(
      hasRelicDropData([
        { name: "Requiem Eterna Relic", drops: drop },
        { name: "Requiem Eterna Relic", dropCount: 2 },
        { name: "Unknown A1 Intact", dropCount: 2 },
        { drops: drop },
        refinement({ dropCount: 0 }),
      ] as never),
    ).toBe(false);
  });
});

describe("isRelicRefinementName", () => {
  it("accepts tier, code and quality", () => {
    expect(isRelicRefinementName("Lith A1 Intact")).toBe(true);
    expect(isRelicRefinementName("Requiem I Radiant")).toBe(true);
    expect(isRelicRefinementName("Vanguard Foo Bar Flawless")).toBe(true);
  });

  it("rejects non-refinement names", () => {
    expect(isRelicRefinementName("Requiem Eterna Relic")).toBe(false);
    expect(isRelicRefinementName("Lith Intact")).toBe(false);
    expect(isRelicRefinementName("Void A1 Intact")).toBe(false);
    expect(isRelicRefinementName("")).toBe(false);
    expect(isRelicRefinementName(undefined)).toBe(false);
  });
});
