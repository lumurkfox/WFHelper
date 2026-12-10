import { describe, expect, it } from "vitest";

import {
  isConsumableRelicReward,
  isFormaBlueprintReward,
} from "../../config/shared/relicRewardKinds";

const FORMA_BP = "/Lotus/Types/Recipes/Components/FormaBlueprint";

// Every consumable the bundled relic data drops, as the data spells it.
const CONSUMABLES = [
  { name: "Forma Blueprint", uniqueName: FORMA_BP },
  {
    name: "Exilus Weapon Adapter Blueprint",
    uniqueName: "/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint",
  },
  { name: "1200X Kuva", uniqueName: "/Lotus/Types/Items/MiscItems/Kuva" },
  { name: "Riven Sliver", uniqueName: "/Lotus/Types/Items/MiscItems/RivenFragment" },
  {
    name: "Ayatan Amber Star",
    uniqueName: "/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB",
    urlName: "ayatan_amber_star",
  },
];

describe("isFormaBlueprintReward", () => {
  it("matches by uniqueName, name, count prefix, casing and slug", () => {
    expect(isFormaBlueprintReward({ name: "x", uniqueName: FORMA_BP })).toBe(true);
    expect(isFormaBlueprintReward({ name: "Forma Blueprint" })).toBe(true);
    expect(isFormaBlueprintReward({ name: "2X Forma Blueprint" })).toBe(true);
    expect(isFormaBlueprintReward({ name: "2 x forma blueprint" })).toBe(true);
    expect(isFormaBlueprintReward({ name: "FORMA BLUEPRINT" })).toBe(true);
    expect(isFormaBlueprintReward({ name: "Forma", urlName: "forma_blueprint" })).toBe(true);
  });

  it("does not match other Forma items or other consumables", () => {
    expect(isFormaBlueprintReward({ name: "Umbra Forma Blueprint" })).toBe(false);
    expect(isFormaBlueprintReward({ name: "Forma" })).toBe(false);
    expect(isFormaBlueprintReward({ name: "Kuva" })).toBe(false);
  });

  it("tolerates malformed fields", () => {
    expect(isFormaBlueprintReward({})).toBe(false);
    expect(isFormaBlueprintReward({ name: 3, uniqueName: null, urlName: {} })).toBe(false);
  });
});

describe("isConsumableRelicReward", () => {
  it("matches every listed consumable by uniqueName alone", () => {
    for (const reward of CONSUMABLES) {
      expect(
        isConsumableRelicReward({ name: "?", uniqueName: reward.uniqueName }),
        reward.name,
      ).toBe(true);
    }
  });

  it("matches every listed consumable by name alone, any casing and count prefix", () => {
    for (const reward of CONSUMABLES) {
      expect(isConsumableRelicReward({ name: reward.name }), reward.name).toBe(true);
      expect(isConsumableRelicReward({ name: reward.name.toUpperCase() }), reward.name).toBe(true);
    }
    expect(isConsumableRelicReward({ name: "2X Kuva" })).toBe(true);
    expect(isConsumableRelicReward({ name: "1200 X Kuva" })).toBe(true);
  });

  it("matches the slugged consumables by slug", () => {
    expect(isConsumableRelicReward({ name: "Star", urlName: "ayatan_amber_star" })).toBe(true);
    expect(isConsumableRelicReward({ name: "Forma", urlName: "forma_blueprint" })).toBe(true);
  });

  it("leaves gear, parts and mods alone", () => {
    const others = [
      { name: "Saryn Prime Chassis Blueprint", uniqueName: "/Lotus/Types/Recipes/X" },
      { name: "Umbra Forma Blueprint" },
      { name: "Kuva Bramma" },
      { name: "Lohk", uniqueName: "/Lotus/Upgrades/Mods/Immortal/ImmortalOneMod" },
      { name: "Kavasa Prime Band" },
      { name: "Odonata Prime Blueprint" },
    ];
    for (const reward of others) expect(isConsumableRelicReward(reward), reward.name).toBe(false);
  });
});
