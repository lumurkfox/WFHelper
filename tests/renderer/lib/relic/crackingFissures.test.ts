import { describe, expect, it } from "vitest";

import { crackingFissuresForEra } from "../../../../src/lib/relic/crackingFissures.js";
import type { Fissure } from "../../../../src/types/world.js";

const now = Date.parse("2026-01-01T12:00:00Z");

function fissure(overrides: Fissure = {}, leftMs = 60_000): Fissure {
  return { tier: "Lith", expiry: new Date(now + leftMs).toISOString(), ...overrides };
}

describe("crackingFissuresForEra", () => {
  it("matches planner eras to tiers and limits Requiem to its own fissures", () => {
    const lith = fissure({ tier: "LITH" });
    const requiem = fissure({ tier: "Requiem" });
    const omnia = fissure({ tier: "Omnia" });
    const rows = [lith, requiem, omnia];
    expect(crackingFissuresForEra(rows, "Lith", now)).toEqual([lith, omnia]);
    for (const era of ["Meso", "Neo", "Axi"]) {
      expect(crackingFissuresForEra(rows, era, now)).toEqual([omnia]);
    }
    expect(crackingFissuresForEra(rows, "Requiem", now)).toEqual([requiem]);
  });

  it("requires a valid future expiry and respects the expired flag", () => {
    const lastMoment = fissure({}, 1);
    const rows = [
      fissure({}, -1),
      fissure({}, 0),
      fissure({ expired: true }),
      fissure({ expiry: "invalid" }),
      lastMoment,
    ];
    expect(crackingFissuresForEra(rows, "Lith", now)).toEqual([lastMoment]);
    expect(crackingFissuresForEra(rows, "Lith", now + 1)).toEqual([]);
  });

  it("keeps Steel Path flagged and stable on ties, excluding both Void Storm modes", () => {
    const steel = fissure({ isHard: true });
    const normal = fissure({ isHard: false });
    const rows = [
      steel,
      fissure({ isStorm: true }),
      normal,
      fissure({ isStorm: true, isHard: true }),
    ];
    expect(crackingFissuresForEra(rows, "Lith", now)).toEqual([steel, normal]);
  });

  it("orders by speed then by most time left, ignoring mission label case", () => {
    const rows = [
      fissure({ missionType: "Void Cascade" }, 90_000),
      fissure({ missionType: "Defense" }),
      fissure({ missionType: "Mobile Defense" }, 30_000),
      fissure({ missionType: "Capture" }, 10_000),
      fissure({ missionType: "sPy" }),
    ];
    expect(crackingFissuresForEra(rows, "Lith", now)).toEqual([
      rows[4],
      rows[3],
      rows[2],
      rows[1],
      rows[0],
    ]);
  });

  it("returns an empty list with no matching fissures or no world data", () => {
    expect(crackingFissuresForEra([fissure()], "Neo", now)).toEqual([]);
    expect(crackingFissuresForEra(undefined, "Lith", now)).toEqual([]);
  });
});
