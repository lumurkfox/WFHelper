import { describe, expect, it } from "vitest";

import {
  canSpliceStat,
  formatWfmStatValue,
  hasSplicedStat,
  isMeleeSplitWfmAttribute,
  polarityToWfm,
  wfmAttributeLabel,
} from "../../config/shared/wfmRivenVocabulary";

describe("polarityToWfm", () => {
  it("folds every polarity a riven can roll", () => {
    expect(polarityToWfm("AP_ATTACK")).toBe("madurai");
    expect(polarityToWfm("AP_DEFENSE")).toBe("vazarin");
    expect(polarityToWfm("AP_TACTIC")).toBe("naramon");
  });

  it("keeps the names WFM itself returns", () => {
    expect(polarityToWfm("madurai")).toBe("madurai");
    expect(polarityToWfm("vazarin")).toBe("vazarin");
    expect(polarityToWfm("naramon")).toBe("naramon");
  });

  // Listing one of these fails the auction form, so it must not survive the fold.
  it("rejects a school no riven carries", () => {
    expect(polarityToWfm("AP_POWER")).toBeNull();
    expect(polarityToWfm("AP_WARD")).toBeNull();
    expect(polarityToWfm("AP_UMBRA")).toBeNull();
    expect(polarityToWfm("zenurik")).toBeNull();
    expect(polarityToWfm("")).toBeNull();
    expect(polarityToWfm(null)).toBeNull();
  });
});

describe("wfmAttributeLabel and formatWfmStatValue", () => {
  it("formats magazine_reloaded_s_when_holstered cleanly", () => {
    expect(wfmAttributeLabel("magazine_reloaded_s_when_holstered")).toBe(
      "Magazine Reloaded/s when Holstered",
    );
  });

  it("disambiguates melee and ranged slash attributes when weapon side is known", () => {
    expect(isMeleeSplitWfmAttribute("base_damage_/_melee_damage")).toBe(true);
    expect(isMeleeSplitWfmAttribute("fire_rate_/_attack_speed")).toBe(true);
    expect(isMeleeSplitWfmAttribute("critical_chance")).toBe(false);

    expect(wfmAttributeLabel("base_damage_/_melee_damage")).toBe("Base Damage / Melee Damage");
    expect(wfmAttributeLabel("base_damage_/_melee_damage", false)).toBe("Damage");
    expect(wfmAttributeLabel("base_damage_/_melee_damage", true)).toBe("Melee Damage");
    expect(wfmAttributeLabel("fire_rate_/_attack_speed")).toBe("Fire Rate / Attack Speed");
    expect(wfmAttributeLabel("fire_rate_/_attack_speed", false)).toBe("Fire Rate");
    expect(wfmAttributeLabel("fire_rate_/_attack_speed", true)).toBe("Attack Speed");
  });

  it("formats multipliers, seconds, flat stats, and percentages", () => {
    expect(formatWfmStatValue("damage_to_orokin", 1.54, true)).toBe("x1.54");
    expect(formatWfmStatValue("damage_vs_grineer", 0.72, false)).toBe("x0.72");
    expect(formatWfmStatValue("combo_duration", 6.5, true)).toBe("+6.5s");
    expect(formatWfmStatValue("combo_duration", -4.2, false)).toBe("-4.2s");
    expect(formatWfmStatValue("punch_through", 2.1, true)).toBe("+2.1");
    expect(formatWfmStatValue("range", -1.4, false)).toBe("-1.4");
    expect(formatWfmStatValue("critical_chance", 120, true)).toBe("+120%");
    expect(formatWfmStatValue("zoom", -40, false)).toBe("-40%");
  });
});

describe("splicing helpers", () => {
  it("detects spliced stats via hasSplicedStat", () => {
    expect(hasSplicedStat(["critical_chance", "viral"])).toBe(true);
    expect(hasSplicedStat(["critical_chance", "toxin_damage", "cold_damage"])).toBe(false);
  });

  it("matches official recipes including negative ingredients and dual-recipe stats", () => {
    expect(canSpliceStat("viral", new Set(["toxin_damage", "cold_damage", "zoom"]))).toBe(true);
    expect(
      canSpliceStat("weak_point_damage", new Set(["base_damage_/_melee_damage", "zoom"])),
    ).toBe(true);
    expect(
      canSpliceStat("weak_point_damage", new Set(["base_damage_/_melee_damage", "multishot"])),
    ).toBe(true);
    expect(canSpliceStat("viral", new Set(["toxin_damage", "heat_damage"]))).toBe(false);
  });

  it("blocks splicing a second trait onto an already-spliced riven", () => {
    expect(canSpliceStat("viral", new Set(["gas", "toxin_damage", "cold_damage"]))).toBe(false);
  });
});
