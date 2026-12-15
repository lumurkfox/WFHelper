import { describe, expect, it } from "vitest";

import {
  FISSURE_MISSION_TYPES,
  MISSION_TYPE_LABELS,
  fissureMissionsForPlanet,
  fissurePlanetsForMission,
  migrateFissureRuleMission,
  missionTypeMatches,
} from "../../config/shared/missionTypes";
import { FISSURE_PLANETS } from "../../config/shared/fissurePlanets";

describe("MISSION_TYPE_LABELS", () => {
  it("uses DE's mission-type meanings", () => {
    expect(MISSION_TYPE_LABELS.MT_TERRITORY).toBe("Interception");
    expect(MISSION_TYPE_LABELS.MT_PURIFY).toBe("Infested Salvage");
    expect(MISSION_TYPE_LABELS.MT_ARTIFACT).toBe("Disruption");
    expect(MISSION_TYPE_LABELS.MT_CORRUPTION).toBe("Void Flood");
    expect(MISSION_TYPE_LABELS.MT_ARMAGEDDON).toBe("Void Armageddon");
    expect(MISSION_TYPE_LABELS.MT_EXTERMINATION).toBe("Exterminate");
    expect(MISSION_TYPE_LABELS.MT_MAYHEM).toBe("Mayhem");
    expect(MISSION_TYPE_LABELS.MT_RACKET).toBe("Racket");
  });

  it("drops enum keys DE never emits", () => {
    for (const invented of [
      "MT_INTERCEPTION",
      "MT_EXCAVATION",
      "MT_NEST",
      "MT_SECTOR",
      "MT_VOID_FLOOD",
      "MT_VOID_ARMAGEDDON",
    ]) {
      expect(MISSION_TYPE_LABELS[invented]).toBeUndefined();
    }
  });
});

describe("FISSURE_MISSION_TYPES", () => {
  it("offers only mission types a fissure can run", () => {
    expect(FISSURE_MISSION_TYPES).toContain("Void Flood");
    expect(FISSURE_MISSION_TYPES).toContain("Alchemy");
    expect(FISSURE_MISSION_TYPES).toContain("Assault");
    expect(FISSURE_MISSION_TYPES).toContain("Infested Salvage");
    expect(FISSURE_MISSION_TYPES).toContain("Interception");
    expect(FISSURE_MISSION_TYPES).not.toContain("any");
  });

  it("keeps the two mission types the old dropdown offered", () => {
    // Saved rules render read-only and match by label, so dropping either only
    // costs the user the ability to create that rule again.
    expect(FISSURE_MISSION_TYPES).toContain("Assassination");
    expect(FISSURE_MISSION_TYPES).toContain("Defection");
  });

  it("includes the railjack-only void storm missions", () => {
    expect(FISSURE_MISSION_TYPES).toContain("Skirmish");
    expect(FISSURE_MISSION_TYPES).toContain("Volatile");
    expect(FISSURE_MISSION_TYPES).toContain("Orphix");
  });

  it("has no duplicates", () => {
    expect(new Set(FISSURE_MISSION_TYPES).size).toBe(FISSURE_MISSION_TYPES.length);
  });
});

describe("missionTypeMatches", () => {
  it("treats any and an empty rule as a wildcard", () => {
    expect(missionTypeMatches("any", "Interception")).toBe(true);
    expect(missionTypeMatches("", "Interception")).toBe(true);
  });

  it("ignores case and padding", () => {
    expect(missionTypeMatches("interception", "Interception")).toBe(true);
    expect(missionTypeMatches("MOBILE DEFENSE", " Mobile  Defense ")).toBe(true);
  });

  it("matches a rule saved with the old Extermination wording", () => {
    expect(missionTypeMatches("Extermination", "Exterminate")).toBe(true);
    expect(missionTypeMatches("Exterminate", "Extermination")).toBe(true);
    expect(missionTypeMatches("Exterminate", "Exterminate")).toBe(true);
  });

  it("does not match a different mission", () => {
    expect(missionTypeMatches("Defense", "Mobile Defense")).toBe(false);
    expect(missionTypeMatches("Infested Salvage", "Interception")).toBe(false);
  });
});

describe("planet and mission pickers", () => {
  it("offers Perita's six missions once Perita is picked", () => {
    expect(fissureMissionsForPlanet("Perita")).toEqual([
      "Assassination",
      "Convoy",
      "Engineer Defense",
      "Exterminate",
      "Harvest",
      "Survival",
    ]);
  });

  it("offers Fornax's six missions once Fornax is picked", () => {
    expect(fissureMissionsForPlanet("Fornax")).toEqual([
      "Assassination",
      "Mayhem",
      "Racket",
      "Spy",
      "Survival",
      "Void Cascade",
    ]);
  });

  it("keeps Perita-only missions off other planets but offers everything for any planet", () => {
    expect(fissureMissionsForPlanet("Earth")).not.toContain("Harvest");
    expect(fissureMissionsForPlanet("Earth")).toContain("Defense");
    expect(fissureMissionsForPlanet("any")).toEqual(FISSURE_MISSION_TYPES);
  });

  it("offers only Perita for a Perita-only mission", () => {
    expect(fissurePlanetsForMission("Harvest", FISSURE_PLANETS)).toEqual(["Perita"]);
    expect(fissurePlanetsForMission("Convoy", FISSURE_PLANETS)).toEqual(["Perita"]);
  });

  it("offers only Fornax for Mayhem and Racket, and keeps both off other planets", () => {
    expect(fissurePlanetsForMission("Mayhem", FISSURE_PLANETS)).toEqual(["Fornax"]);
    expect(fissurePlanetsForMission("Racket", FISSURE_PLANETS)).toEqual(["Fornax"]);
    expect(fissureMissionsForPlanet("Earth")).not.toContain("Mayhem");
    expect(fissureMissionsForPlanet("Perita")).not.toContain("Racket");
    expect(fissureMissionsForPlanet("any")).toContain("Mayhem");
  });

  it("drops Fornax for a mission it does not run", () => {
    expect(fissurePlanetsForMission("Defense", FISSURE_PLANETS)).not.toContain("Fornax");
    expect(fissurePlanetsForMission("Void Cascade", FISSURE_PLANETS)).toContain("Fornax");
  });

  it("drops Perita for a mission it does not run", () => {
    expect(fissurePlanetsForMission("Defense", FISSURE_PLANETS)).not.toContain("Perita");
    expect(fissurePlanetsForMission("Survival", FISSURE_PLANETS)).toContain("Perita");
    expect(fissurePlanetsForMission("any", FISSURE_PLANETS)).toEqual(FISSURE_PLANETS);
  });

  it("offers every planet-only mission in the fissure list", () => {
    for (const planet of ["Fornax", "Perita"]) {
      for (const m of fissureMissionsForPlanet(planet)) expect(FISSURE_MISSION_TYPES).toContain(m);
    }
  });
});

describe("migrateFissureRuleMission", () => {
  it("renames only Perita's old Defense and Mobile Defense rules", () => {
    expect(migrateFissureRuleMission("Defense", "Perita")).toBe("Harvest");
    expect(migrateFissureRuleMission("mobile defense", "perita")).toBe("Engineer Defense");
    expect(migrateFissureRuleMission("Survival", "Perita")).toBe("Survival");
    expect(migrateFissureRuleMission("Defense", "Earth")).toBe("Defense");
    expect(migrateFissureRuleMission("Defense", "any")).toBe("Defense");
  });

  it("ignores inherited object member names", () => {
    expect(migrateFissureRuleMission("constructor", "Perita")).toBe("constructor");
    expect(missionTypeMatches("constructor", "Capture")).toBe(false);
  });

  it("leaves a migrated rule matching the renamed fissure", () => {
    expect(missionTypeMatches(migrateFissureRuleMission("Defense", "Perita"), "Harvest")).toBe(
      true,
    );
  });
});
