import { describe, expect, it } from "vitest";

import { FISSURE_PLANETS, nodeIsOnPlanet } from "../../config/shared/fissurePlanets";

describe("nodeIsOnPlanet", () => {
  it("matches the parser's 'Node, Planet' labels", () => {
    expect(nodeIsOnPlanet("Marduk, Void", "Void")).toBe(true);
    expect(nodeIsOnPlanet("Taveuni, Kuva Fortress", "Kuva Fortress")).toBe(true);
    expect(nodeIsOnPlanet("Basalt, Perita", "Perita")).toBe(true);
  });

  it("matches the region table's 'Node (Planet)' labels", () => {
    expect(nodeIsOnPlanet("Marduk (Void)", "Void")).toBe(true);
    expect(nodeIsOnPlanet("Assassination (Fornax)", "Fornax")).toBe(true);
  });

  it("ignores case and surrounding space", () => {
    expect(nodeIsOnPlanet("  Basalt, PERITA ", "perita")).toBe(true);
  });

  it("needs the whole planet name as the suffix", () => {
    expect(nodeIsOnPlanet("Basalt, Perita", "Fornax")).toBe(false);
    expect(nodeIsOnPlanet("Taveuni, Kuva Fortress", "Fortress")).toBe(false);
    expect(nodeIsOnPlanet("Plato, Lua", "Lu")).toBe(false);
    expect(nodeIsOnPlanet("Void Cascade", "Void")).toBe(false);
  });

  it("never matches an unnamed node or an empty planet", () => {
    expect(nodeIsOnPlanet("TauNode155", "Perita")).toBe(false);
    expect(nodeIsOnPlanet("Basalt, Perita", "")).toBe(false);
  });
});

describe("FISSURE_PLANETS", () => {
  it("offers the Tau systems", () => {
    expect(FISSURE_PLANETS).toContain("Fornax");
    expect(FISSURE_PLANETS).toContain("Perita");
  });

  it("lists each planet once", () => {
    expect(new Set(FISSURE_PLANETS).size).toBe(FISSURE_PLANETS.length);
  });
});
