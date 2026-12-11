import { describe, expect, it } from "vitest";

import { isRelicVaulted } from "../../services/relicVaulting";

describe("isRelicVaulted", () => {
  it("trusts the vaulted flag only while the relic drops nowhere", () => {
    expect(isRelicVaulted({ vaulted: true, drops: [] })).toBe(true);
    expect(isRelicVaulted({ vaulted: true })).toBe(true);
    expect(
      isRelicVaulted({ vaulted: true, drops: [{ location: "Void/Hepit", chance: 0.1 }] as never }),
    ).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 3 })).toBe(false);
    expect(isRelicVaulted({ vaulted: false, drops: [] })).toBe(false);
  });
});
