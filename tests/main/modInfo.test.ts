import { describe, expect, it } from "vitest";

import {
  RENDERER_DROP_LIMIT,
  buildModInfo,
  classifyDropLocation,
  isOwnDrop,
  ownDrops,
  rendererModDrops,
} from "../../config/shared/modInfo";
import { trimWfcdRow } from "../../config/shared/wfcdCategories";

describe("classifyDropLocation", () => {
  it("files open-world bounties under bounty with their planet", () => {
    expect(
      classifyDropLocation("Venus/Orb Vallis (Level 40 - 60 Orb Vallis Bounty), Rotation A"),
    ).toEqual({ kind: "bounty", place: "Venus" });
    expect(
      classifyDropLocation(
        "Deimos/Cambion Drift (Level 50 - 60 Arcana Isolation Vault), Rotation C",
      ),
    ).toEqual({ kind: "bounty", place: "Deimos" });
  });

  it("files node rewards under mission with their planet", () => {
    expect(classifyDropLocation("Mars/Kadesh (Defense), Rotation A")).toEqual({
      kind: "mission",
      place: "Mars",
    });
    expect(classifyDropLocation("Dark Refractory, Deimos/Hive (Exterminate)")).toEqual({
      kind: "mission",
      place: "Deimos",
    });
  });

  it("treats rotation rewards without a node as missions", () => {
    expect(classifyDropLocation("Arbitrations, Rotation B")).toEqual({ kind: "mission" });
  });

  it("splits syndicate offerings from enemy drops", () => {
    expect(classifyDropLocation("Steel Meridian, General")).toEqual({ kind: "syndicate" });
    expect(classifyDropLocation("Corpus Sniper Target")).toEqual({ kind: "enemy" });
  });

  it("files relics apart from enemies", () => {
    expect(classifyDropLocation("Requiem III Relic")).toEqual({ kind: "relic" });
    expect(classifyDropLocation("Requiem III Relic (Radiant)")).toEqual({ kind: "relic" });
    expect(classifyDropLocation("Requiem ETERNA Relic")).toEqual({ kind: "relic" });
  });

  it("files vaults, caches and reward pools under other", () => {
    expect(classifyDropLocation("Derelict Vault")).toEqual({ kind: "other" });
    expect(classifyDropLocation("Sorties")).toEqual({ kind: "other" });
    expect(classifyDropLocation("Rare Orokin Storage Container")).toEqual({ kind: "other" });
    expect(classifyDropLocation("The Descendia: Infernum 20 Triple Arcane Rewards")).toEqual({
      kind: "other",
    });
  });

  it("does not file a level-ranged named enemy as a bounty", () => {
    for (const range of ["0 - 69", "70 - 79", "80 - 100"]) {
      expect(classifyDropLocation(`Kuva Lich Agor Rok (Level ${range})`)).toEqual({
        kind: "enemy",
      });
    }
  });

  it("files Fomorian Sabotage as a mission", () => {
    expect(classifyDropLocation("Fomorian Sabotage")).toEqual({ kind: "mission" });
  });

  it("takes the place of a slashless bounty from the text before its level range", () => {
    expect(classifyDropLocation("Höllvania (Level  115 - 120 WF1999 Bounty), Rotation C")).toEqual({
      kind: "bounty",
      place: "Höllvania",
    });
    // Not for enemies: their text is a name, not a place.
    expect(classifyDropLocation("Eidolon Hydrolyst (Capture)")).toEqual({ kind: "enemy" });
    expect(classifyDropLocation("Isolation Vault Bounty")).toEqual({ kind: "bounty" });
  });

  it("keeps plain creature names as enemies", () => {
    expect(classifyDropLocation("Terra Crewman")).toEqual({ kind: "enemy" });
    expect(classifyDropLocation("Eidolon Hydrolyst (Capture)")).toEqual({ kind: "enemy" });
    expect(classifyDropLocation("Orb Vallis - Spaceport Enemies")).toEqual({ kind: "enemy" });
  });
});

describe("buildModInfo places", () => {
  it("tags a slashless bounty with its place", () => {
    const antiV = buildModInfo({
      category: "Mods",
      name: "Anti-V",
      type: "Melee Mod",
      drops: [
        {
          location: "Höllvania (Level  115 - 120 WF1999 Bounty), Rotation C",
          type: "Anti-V",
        },
      ],
    });
    expect(antiV?.sources).toEqual(["bounty", "bounty@Höllvania", "place:Höllvania"]);
  });
});

describe("open-world jobs without the word bounty", () => {
  it("files Profit-Taker and Plague Star stages as bounties on their planet", () => {
    expect(
      classifyDropLocation("Venus/Orb Vallis (Level 40 - 60 PROFIT-TAKER - PHASE 1), Rotation A"),
    ).toEqual({ kind: "bounty", place: "Venus" });
    expect(classifyDropLocation("Earth/Cetus (Level 15 - 25 Plague Star)")).toEqual({
      kind: "bounty",
      place: "Earth",
    });
  });
});

describe("buildModInfo", () => {
  const synthReflex = {
    category: "Mods",
    type: "Warframe Mod",
    rarity: "Rare",
    polarity: "madurai",
    modSet: "/Lotus/Upgrades/Mods/Sets/Synth/SynthSetMod",
    compatName: "WARFRAME",
    isAugment: true,
    fusionLimit: 3,
    drops: [
      { location: "Venus/Orb Vallis (Level 40 - 60 Orb Vallis Bounty), Rotation A" },
      { location: "Corpus Sniper Target" },
      { location: "Corpus Supra Target" },
    ],
  };

  it("keeps rarity, set, slot and sorted source tags", () => {
    expect(buildModInfo(synthReflex)).toEqual({
      rarity: "Rare",
      polarity: "madurai",
      set: "Synth",
      compat: "WARFRAME",
      augment: true,
      rankCap: 3,
      sources: ["bounty", "bounty@Venus", "enemy", "place:Venus"],
    });
  });

  it("survives the WFCD feed projection", () => {
    const projected = trimWfcdRow({
      uniqueName: "/Lotus/Synth",
      name: "Synth Reflex",
      ...synthReflex,
    });
    expect(buildModInfo(projected ?? {})).toEqual(buildModInfo(synthReflex));
  });

  it("skips rows that are not collectable cards", () => {
    expect(buildModInfo({ category: "Arcanes" })).toBeUndefined();
    expect(buildModInfo({ category: "Mods", type: "Focus Way" })).toBeUndefined();
    expect(buildModInfo({ category: "Mods", type: "Rifle Riven Mod" })).toBeUndefined();
    expect(buildModInfo({ category: "Mods", type: "Mod Set Mod" })).toBeUndefined();
    expect(
      buildModInfo({ category: "Mods", type: "Warframe Mod", excludeFromCodex: true }),
    ).toBeUndefined();
  });

  it("gives a mod with no drop data no sources", () => {
    expect(buildModInfo({ category: "Mods", type: "Melee Mod" })).toEqual({ sources: [] });
  });

  it("pairs each drop's kind with its own planet", () => {
    const bloodRush = {
      category: "Mods",
      name: "Blood Rush",
      type: "Melee Mod",
      drops: [
        { location: "Lua/Pavlov (Spy), Rotation A", type: "Blood Rush" },
        {
          location: "Deimos/Cambion Drift (Level 30 - 40 Cambion Drift Bounty), Rotation A",
          type: "Blood Rush",
        },
      ],
    };
    const { sources } = buildModInfo(bloodRush) ?? { sources: [] };
    expect(sources).toContain("mission@Lua");
    expect(sources).toContain("bounty@Deimos");
    expect(sources).not.toContain("bounty@Lua");
    expect(sources).not.toContain("mission@Deimos");
  });

  it("ignores drops typed as another card", () => {
    const bodyCount = buildModInfo({
      category: "Mods",
      name: "Body Count",
      type: "Melee Mod",
      drops: [
        {
          location: "Deimos/Cambion Drift (Level 15 - 25 Cambion Drift Bounty), Rotation C",
          type: "Body Count",
        },
        { location: "Jupiter/The Ropalolyst (Assassination)", type: "Amalgam Furax Body Count" },
      ],
    });
    expect(bodyCount?.sources).toEqual(["bounty", "bounty@Deimos", "place:Deimos"]);

    const fass = buildModInfo({
      category: "Mods",
      name: "Fass",
      type: "Parazon Mod",
      drops: [
        { location: "Requiem III Relic", type: "Fass" },
        { location: "Deimos/Munio (Defense), Rotation C", type: "Fass Canticle" },
      ],
    });
    expect(fass?.sources).toEqual(["relic"]);
  });

  it("keeps untyped drops and compares the type without case or padding", () => {
    const info = buildModInfo({
      category: "Mods",
      name: "Fass",
      drops: [
        { location: "Terra Crewman" },
        { location: "Lua/Pavlov (Spy), Rotation A", type: " FASS " },
        { location: "Jupiter/Io (Defense)", type: "" },
      ],
    });
    expect(info?.sources).toEqual([
      "enemy",
      "mission",
      "mission@Jupiter",
      "mission@Lua",
      "place:Jupiter",
      "place:Lua",
    ]);
  });

  it("tags a source far past the first drops", () => {
    const filler = Array.from({ length: RENDERER_DROP_LIMIT + 7 }, () => ({
      location: "Terra Crewman",
      type: "Stretch",
      chance: 0.5,
    }));
    const stretch = {
      category: "Mods",
      name: "Stretch",
      drops: [
        ...filler,
        { location: "Ceres/Gabii (Survival), Rotation A", type: "Stretch", chance: 0.1 },
      ],
    };
    expect(buildModInfo(stretch)?.sources).toEqual([
      "enemy",
      "mission",
      "mission@Ceres",
      "place:Ceres",
    ]);
  });

  it("drops malformed fields instead of throwing", () => {
    const cases = [
      { modSet: ["/Lotus/Sets/Synth/SynthSetMod"], rarity: 3, polarity: {}, compatName: 7 },
      { modSet: 12, isAugment: "true", fusionLimit: "5" },
      { fusionLimit: Number.NaN },
      { fusionLimit: Number.POSITIVE_INFINITY },
      { drops: "Venus" },
      { drops: { length: 3 } },
      { drops: [null, 4, "x", [], { location: 9 }, { location: "" }, { type: "Mod" }] },
    ];
    for (const patch of cases) {
      expect(buildModInfo({ category: "Mods", type: "Melee Mod", ...patch })).toEqual({
        sources: [],
      });
    }
    expect(
      buildModInfo({ category: "Mods", type: 5, name: 5, drops: [{ location: "Terra Crewman" }] }),
    ).toEqual({ sources: ["enemy"] });
  });
});

describe("isOwnDrop", () => {
  it("accepts the card's own type, an augment's qualified type and untyped drops", () => {
    expect(isOwnDrop("Fass", "Fass")).toBe(true);
    expect(isOwnDrop("Fass", " FASS ")).toBe(true);
    expect(isOwnDrop("Abating Link", "Abating Link (Trinity)")).toBe(true);
    expect(isOwnDrop("Fass", undefined)).toBe(true);
    expect(isOwnDrop("Fass", "")).toBe(true);
    expect(isOwnDrop(undefined, "Anything")).toBe(true);
  });

  it("rejects another card that merely starts or ends with the name", () => {
    expect(isOwnDrop("Fass", "Fass Canticle")).toBe(false);
    expect(isOwnDrop("Body Count", "Amalgam Furax Body Count")).toBe(false);
    expect(isOwnDrop("Guardian", "Guardian Derision")).toBe(false);
    expect(isOwnDrop("Guardian", "Guardian Armor (Chroma)")).toBe(false);
    expect(isOwnDrop("Guardian", "Arcane Guardian")).toBe(false);
  });
});

describe("mod source drops", () => {
  const abatingLink = {
    category: "Mods",
    name: "Abating Link",
    isAugment: true,
    drops: [
      { location: "Steel Meridian, General", type: "Abating Link (Trinity)", chance: 0.5 },
      { location: "Red Veil, Operator", type: "Abating Link (Trinity)", chance: 0.5 },
    ],
  };

  it("counts the qualified type of a syndicate augment as the card's own", () => {
    expect(buildModInfo(abatingLink)?.sources).toEqual(["syndicate"]);
    expect(ownDrops(abatingLink)).toHaveLength(2);
    expect(rendererModDrops(abatingLink)).toEqual(abatingLink.drops);
  });

  it("keeps a late mission in the tags and in the renderer drops", () => {
    const enemies = Array.from({ length: RENDERER_DROP_LIMIT + 5 }, (_, i) => ({
      location: `Corpus Crewman ${i}`,
      type: "Vitality",
      chance: 0.3,
    }));
    const lua = { location: "Lua/Pavlov (Spy), Rotation A", type: "Vitality", chance: 0.01 };
    const row = { category: "Mods", name: "Vitality", drops: [...enemies, lua] };

    const tags = buildModInfo(row)?.sources ?? [];
    expect(tags).toContain("mission@Lua");
    expect(tags).toContain("place:Lua");
    const sent = rendererModDrops(row);
    expect(sent).toContain(lua);
    // One enemy stands for the kind, then the list fills to the limit.
    expect(sent).toHaveLength(RENDERER_DROP_LIMIT);
  });

  it("sends only the card's own drops when another card's come first", () => {
    const derision = Array.from({ length: 25 }, (_, i) => ({
      location: `Grineer Lancer ${i}`,
      type: "Guardian Derision",
      chance: 0.9,
    }));
    const own = { location: "Mars/Kadesh (Defense), Rotation A", type: "Guardian", chance: 0.02 };
    const row = { category: "Mods", name: "Guardian", drops: [...derision, own] };

    expect(rendererModDrops(row)).toEqual([own]);
    expect(buildModInfo(row)?.sources).toEqual(["mission", "mission@Mars", "place:Mars"]);
  });

  it("picks the best-chance drop for each tag and orders the list by chance", () => {
    const crowd = Array.from({ length: RENDERER_DROP_LIMIT + 5 }, (_, i) => ({
      location: `Corpus Crewman ${i}`,
      chance: 0.1,
    }));
    const best = { location: "Corpus Sniper Target", chance: 0.4 };
    const venus = { location: "Venus/Fossa (Sabotage)", chance: 0.02 };
    const sent = rendererModDrops({ name: "X", drops: [...crowd, venus, best] });
    expect(sent[0]).toBe(best);
    expect(sent).toContain(venus);
    expect(sent).toHaveLength(RENDERER_DROP_LIMIT);
    expect(sent.at(-1)).toBe(venus);
  });

  it("returns nothing for rows without usable drops", () => {
    expect(rendererModDrops({ name: "X" })).toEqual([]);
    expect(rendererModDrops({ name: "X", drops: [null, { location: "" }, 4] })).toEqual([]);
  });
});
