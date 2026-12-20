// The vocabulary warframe.market keys riven auctions on. Attribute slugs do not
// follow display-name normalization, so they are listed rather than derived.
// Source: https://api.warframe.market/v1/riven/attributes

const WFM_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  magazine_reloaded_s_when_holstered: "Magazine Reloaded/s when Holstered",
};

const WFM_MELEE_SPLIT_LABELS: Readonly<Record<string, { ranged: string; melee: string }>> = {
  "base_damage_/_melee_damage": { ranged: "Damage", melee: "Melee Damage" },
  "fire_rate_/_attack_speed": { ranged: "Fire Rate", melee: "Attack Speed" },
};

/** True when a WFM slug combines a ranged stat and its melee counterpart. */
export function isMeleeSplitWfmAttribute(urlName: string): boolean {
  return Object.prototype.hasOwnProperty.call(WFM_MELEE_SPLIT_LABELS, urlName);
}

/** "fire_rate_/_attack_speed" -> "Fire Rate / Attack Speed", or the weapon-side label when `isMelee` is known. */
export function wfmAttributeLabel(urlName: string, isMelee?: boolean): string {
  if (typeof isMelee === "boolean" && isMeleeSplitWfmAttribute(urlName)) {
    const split = WFM_MELEE_SPLIT_LABELS[urlName];
    return isMelee ? split.melee : split.ranged;
  }
  return (
    WFM_LABEL_OVERRIDES[urlName] ??
    urlName.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase())
  );
}

/** Spliced riven attributes introduced in Update 44.1.0; always positive and limited to one per riven. */
export const SPLICED_WFM_URL_NAMES: ReadonlySet<string> = new Set([
  "gas",
  "corrosive",
  "viral",
  "radiation",
  "blast",
  "magnetic",
  "damage_to_orokin",
  "damage_to_techrot",
  "damage_to_scaldra",
  "status_damage",
  "weak_point_damage",
  "weak_point_critical_chance",
  "ammo_efficiency",
  "magazine_reloaded_s_when_holstered",
  "melee_damage_on_heavy_attack",
  "heavy_attack_wind_up_speed",
  "parry_angle",
  "slam_attack_damage",
]);

/** Ingredient pairs (in WFM url_name form) that can be spliced into each spliced trait. */
const SPLICED_RECIPES: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  gas: [["toxin_damage", "heat_damage"]],
  corrosive: [["toxin_damage", "electric_damage"]],
  viral: [["toxin_damage", "cold_damage"]],
  radiation: [["heat_damage", "electric_damage"]],
  blast: [["heat_damage", "cold_damage"]],
  magnetic: [["electric_damage", "cold_damage"]],
  damage_to_orokin: [["damage_vs_corpus", "damage_vs_grineer"]],
  damage_to_techrot: [["damage_vs_corpus", "damage_vs_infested"]],
  damage_to_scaldra: [["damage_vs_infested", "damage_vs_grineer"]],
  status_damage: [["base_damage_/_melee_damage", "status_chance"]],
  weak_point_damage: [
    ["base_damage_/_melee_damage", "zoom"],
    ["base_damage_/_melee_damage", "multishot"],
  ],
  weak_point_critical_chance: [
    ["critical_chance", "zoom"],
    ["critical_chance", "multishot"],
  ],
  ammo_efficiency: [
    ["magazine_capacity", "reload_speed"],
    ["recoil", "ammo_maximum"],
  ],
  magazine_reloaded_s_when_holstered: [
    ["ammo_maximum", "reload_speed"],
    ["ammo_maximum", "magazine_capacity"],
  ],
  melee_damage_on_heavy_attack: [["channeling_efficiency", "chance_to_gain_extra_combo_count"]],
  heavy_attack_wind_up_speed: [["channeling_efficiency", "combo_duration"]],
  parry_angle: [["fire_rate_/_attack_speed", "range"]],
  slam_attack_damage: [["base_damage_/_melee_damage", "fire_rate_/_attack_speed"]],
};

/** WFM faction attributes stored as x1.xx multipliers rather than percentages. */
export const WFM_MULTIPLIER_URL_NAMES: ReadonlySet<string> = new Set([
  "damage_vs_grineer",
  "damage_vs_corpus",
  "damage_vs_infested",
  "damage_to_orokin",
  "damage_to_techrot",
  "damage_to_scaldra",
]);

/** WFM attributes displayed without a percent suffix. */
const WFM_FLAT_URL_NAMES: ReadonlySet<string> = new Set([
  "punch_through",
  "range",
  "channeling_damage",
  "combo_duration",
  "parry_angle",
]);

/** True when any attribute slug in the listing is already a spliced trait. */
export function hasSplicedStat(urlNames: Iterable<string>): boolean {
  for (const slug of urlNames) {
    if (SPLICED_WFM_URL_NAMES.has(slug)) return true;
  }
  return false;
}

/** True when an unspliced riven carries both ingredients (positive or negative) for targetSlug. */
export function canSpliceStat(targetSlug: string, allListingSlugs: ReadonlySet<string>): boolean {
  const recipes = SPLICED_RECIPES[targetSlug];
  if (!recipes || hasSplicedStat(allListingSlugs)) return false;
  return recipes.some(([a, b]) => allListingSlugs.has(a) && allListingSlugs.has(b));
}

/** Formats a WFM auction attribute value with its unit and sign. */
export function formatWfmStatValue(urlName: string, value: number, positive: boolean): string {
  if (WFM_MULTIPLIER_URL_NAMES.has(urlName) && value > 0 && value < 3) {
    return `x${value}`;
  }
  const sign = positive ? "+" : "-";
  const magnitude = Math.abs(value);
  if (urlName === "combo_duration") return `${sign}${magnitude}s`;
  if (WFM_FLAT_URL_NAMES.has(urlName)) return `${sign}${magnitude}`;
  return `${sign}${magnitude}%`;
}

/** Game upgrade tag to WFM auction attribute url_name. */
export const TAG_TO_WFM_URL_NAME: Record<string, string> = {
  WeaponCritChanceMod: "critical_chance",
  WeaponCritDamageMod: "critical_damage",
  WeaponFireIterationsMod: "multishot",
  WeaponFireRateMod: "fire_rate_/_attack_speed",
  WeaponDamageAmountMod: "base_damage_/_melee_damage",
  WeaponReloadSpeedMod: "reload_speed",
  WeaponStunChanceMod: "status_chance",
  WeaponProcTimeMod: "status_duration",
  WeaponPunctureDepthMod: "punch_through",
  WeaponClipMaxMod: "magazine_capacity",
  WeaponAmmoMaxMod: "ammo_maximum",
  WeaponRecoilReductionMod: "recoil",
  WeaponZoomFovMod: "zoom",
  WeaponProjectileSpeedMod: "projectile_speed",
  WeaponImpactDamageMod: "impact_damage",
  WeaponArmorPiercingDamageMod: "puncture_damage",
  WeaponSlashDamageMod: "slash_damage",
  WeaponFreezeDamageMod: "cold_damage",
  WeaponFireDamageMod: "heat_damage",
  WeaponElectricityDamageMod: "electric_damage",
  WeaponToxinDamageMod: "toxin_damage",
  WeaponFactionDamageGrineer: "damage_vs_grineer",
  WeaponFactionDamageCorpus: "damage_vs_corpus",
  WeaponFactionDamageInfested: "damage_vs_infested",
  WeaponMeleeDamageMod: "base_damage_/_melee_damage",
  WeaponMeleeRangeIncMod: "range",
  ComboDurationMod: "combo_duration",
  SlideAttackCritChanceMod: "critical_chance_on_slide_attack",
  WeaponMeleeFinisherDamageMod: "finisher_damage",
  WeaponMeleeComboEfficiencyMod: "channeling_efficiency",
  WeaponMeleeComboInitialBonusMod: "channeling_damage",
  WeaponMeleeComboPointsOnHitMod: "chance_to_gain_combo_count",
  WeaponMeleeComboBonusOnHitMod: "chance_to_gain_extra_combo_count",
  WeaponMeleeFactionDamageGrineer: "damage_vs_grineer",
  WeaponMeleeFactionDamageCorpus: "damage_vs_corpus",
  WeaponMeleeFactionDamageInfested: "damage_vs_infested",
  WeaponGasDamageMod: "gas",
  WeaponCorrosiveDamageMod: "corrosive",
  WeaponViralDamageMod: "viral",
  WeaponRadiationDamageMod: "radiation",
  WeaponBlastDamageMod: "blast",
  WeaponMagneticDamageMod: "magnetic",
  WeaponFactionDamageOrokin: "damage_to_orokin",
  WeaponFactionDamageTechrot: "damage_to_techrot",
  WeaponFactionDamageScaldra: "damage_to_scaldra",
  WeaponStatusDamage: "status_damage",
  WeaponWeakpointDamage: "weak_point_damage",
  WeaponWeakpointCriticalChance: "weak_point_critical_chance",
  WeaponAmmoEfficiency: "ammo_efficiency",
  WeaponMagazineReloadHolstered: "magazine_reloaded_s_when_holstered",
  WeaponMeleeHeavyAttackDamageMod: "melee_damage_on_heavy_attack",
  WeaponMeleeHeavyAttackChargeMod: "heavy_attack_wind_up_speed",
  WeaponMeleeParryAngleMod: "parry_angle",
  WeaponMeleeSlamDamageMod: "slam_attack_damage",
};

/** Resolves a game upgrade tag to its WFM attribute url_name. */
export function tagToWfmUrlName(tag: string): string | null {
  return TAG_TO_WFM_URL_NAME[tag] || null;
}

// WFM's "base_damage_/_melee_damage" url_name carries both damage tags.
const WFM_URL_NAME_TO_TAGS = new Map<string, string[]>();
for (const [tag, urlName] of Object.entries(TAG_TO_WFM_URL_NAME)) {
  WFM_URL_NAME_TO_TAGS.set(urlName, [...(WFM_URL_NAME_TO_TAGS.get(urlName) ?? []), tag]);
}

export function wfmUrlNameToTag(urlName: string, isMelee: boolean): string | null {
  const tags = WFM_URL_NAME_TO_TAGS.get(urlName);
  if (!tags) return null;
  return tags.find((tag) => tag.includes("Melee") === isMelee) ?? tags[0];
}

// The game spells polarity AP_ATTACK where WFM names it after the focus school.
// A riven only ever rolls AP_ATTACK, AP_DEFENSE or AP_TACTIC, so those three and
// the names WFM hands back are the whole vocabulary. Any other school is one the
// auction form rejects, so it must never reach a payload or a match.
const POLARITY_TO_WFM: Record<string, string> = {
  ap_attack: "madurai",
  madurai: "madurai",
  ap_defense: "vazarin",
  vazarin: "vazarin",
  ap_tactic: "naramon",
  naramon: "naramon",
};

/** Folds a polarity to the WFM vocabulary; null for anything WFM has no name for. */
export function polarityToWfm(value: string | null | undefined): string | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return POLARITY_TO_WFM[raw] ?? null;
}
