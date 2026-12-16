import { describe, expect, it, vi } from "vitest";

import { getRelicDatabase } from "../../services/relicService";

const relics = vi.hoisted(() => {
  const relic = (name: string, vaulted: boolean) => ({
    uniqueName: `/Lotus/Types/Game/Projections/${name.replace(/ /g, "")}`,
    name,
    category: "Relics",
    vaulted,
    rewards: [{ chance: 25.33, rarity: "Common", item: { name: "Forma Blueprint" } }],
    drops: [],
  });
  const eterna = {
    ...relic("Requiem Eterna Relic", false),
    drops: [
      { location: "Void/Hepit", chance: 0.1 },
      { location: "Void/Ukko", chance: 0.1 },
    ],
  };
  return [
    eterna,
    relic("Lith A1 Intact", true),
    relic("Lith A1 Radiant", true),
    relic("Meso B2 Intact", false),
    relic("Meso B2 Radiant", false),
  ];
});

vi.mock("../../services/bundledGameData", () => ({ readWfcdItems: () => relics }));

vi.mock("../../services/itemDatabase", () => ({
  localizedNameFields: () => ({}),
  lookupItem: () => null,
  lookupItemByNameOrSlug: () => null,
  toIconMirrorUrl: (url: string) => url,
}));

describe("relic vaulting when the source has no drop data", () => {
  it("follows the vaulted flag even when a non-refinement row still has drops", () => {
    const { groups } = getRelicDatabase();
    expect(groups["Lith A1"].vaulted).toBe(true);
    expect(groups["Meso B2"].vaulted).toBe(false);
  });
});
