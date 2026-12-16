import { describe, expect, it, vi } from "vitest";

import { getRelicDatabase, getRelicRewardItems } from "../../services/relicService";

const relics = vi.hoisted(() => {
  const relic = (name: string, vaulted: boolean, rewards: string[], drops = 0) => ({
    uniqueName: `/Lotus/Types/Game/Projections/${name.replace(/ /g, "")}`,
    name,
    category: "Relics",
    vaulted,
    rewards: rewards.map((reward) => ({ chance: 25.33, rarity: "Common", item: { name: reward } })),
    drops: Array.from({ length: drops }, () => ({
      location: "Void/Mithra (Interception), Rotation C",
      chance: 0.29,
    })),
  });
  const withDrops = (name: string, drops: unknown[]) => ({
    ...relic(name, false, []),
    drops,
  });
  const source = (location: string, chance: number) => ({
    location,
    chance,
    type: "Lith D1 Relic",
    rarity: "Uncommon",
  });
  return [
    withDrops("Lith D1 Exceptional", [{ location: "Earlier", chance: 100 }]),
    withDrops("Lith D1 Intact", [
      source(" Void/Mot (Survival), rotation C ", 1),
      source("Void/Mot (Survival), Rotation C", 14.3),
      source("Void/Mot (Survival), Rotation C", 2),
      { ...source("Void/Mot (Survival), Rotation C", 0.29), rotation: " B " },
      source(" Void/Hepit (Capture) ", 14.3),
      source("Void/Ukko (Capture)", 5),
      { chance: 10 },
      { location: " ", chance: 10 },
      { location: 42, chance: 10 },
      ...["10", 0, -1, NaN, Infinity].map((chance) => ({ location: "Invalid", chance })),
      null,
      "invalid",
    ]),
    withDrops("Lith D1 Radiant", [{ location: "Later", chance: 100 }]),
    withDrops(
      "Neo D2 Flawless",
      Array.from({ length: 22 }, (_, i) => ({
        location: `Node ${i}`,
        chance: i + 1,
      })).concat({ location: "Node 21", chance: 1 }),
    ),
    relic("Lith A1 Intact", true, ["Alpha Prime Blueprint", "Shared Prime Barrel"]),
    relic("Lith A1 Radiant", true, ["Alpha Prime Blueprint", "Shared Prime Barrel"]),
    relic("Meso B2 Intact", false, ["Shared Prime Barrel", "Bravo Prime Stock"], 1),
    relic("Axi D4 Intact", false, ["Forma Blueprint"], 1),
    relic("Neo C3 Intact", true, ["Forma Blueprint"]),
    relic("Axi C12 Intact", true, ["Charlie Prime Neuroptics Blueprint"], 2),
  ];
});

vi.mock("../../services/bundledGameData", () => ({ readWfcdItems: () => relics }));

vi.mock("../../services/itemDatabase", () => ({
  localizedNameFields: () => ({}),
  lookupItem: () => null,
  lookupItemByNameOrSlug: () => null,
  toIconMirrorUrl: (url: string) => url,
}));

describe("relic drop locations", () => {
  it("uses intact drops once, keeps the best per rotation and sorts valid percentages", () => {
    expect(getRelicDatabase().groups["Lith D1"].dropLocations).toStrictEqual([
      { location: "Void/Hepit (Capture)", chance: 14.3 },
      { location: "Void/Mot (Survival)", rotation: "C", chance: 14.3 },
      { location: "Void/Ukko (Capture)", chance: 5 },
      { location: "Void/Mot (Survival)", rotation: "B", chance: 0.29 },
    ]);
  });

  it("keeps the top 20 and counts all distinct locations when intact is absent", () => {
    const { dropLocations: drops, dropLocationTotal } = getRelicDatabase().groups["Neo D2"];
    expect(drops?.map((drop) => drop.chance)).toEqual(Array.from({ length: 20 }, (_, i) => 22 - i));
    expect(dropLocationTotal).toBe(22);
  });
});

describe("relic reward vaulting", () => {
  it("lists each reward once, vaulted only while every relic dropping it is vaulted", () => {
    expect(getRelicRewardItems().map(({ name, vaulted }) => ({ name, vaulted }))).toEqual([
      { name: "Alpha Prime Blueprint", vaulted: true },
      { name: "Bravo Prime Stock", vaulted: false },
      { name: "Charlie Prime Neuroptics Blueprint", vaulted: false },
      { name: "Forma Blueprint", vaulted: false },
      { name: "Shared Prime Barrel", vaulted: false },
    ]);
  });
});
