import { get } from "svelte/store";
import { describe, expect, it } from "vitest";

import { tr } from "../../../../src/lib/i18n.js";
import {
  formatRelicDropLocation,
  relicFarmLine,
  relicFarmSummary,
  relicFarmTooltip,
  relicVarziaHint,
} from "../../../../src/lib/relic/relicDropLocations.js";

const t = get(tr);
const wfcdDrop = {
  location: "Eris/Phalan (Interception), Rotation C",
  type: "Axi A21 Relic",
  chance: 14.29,
  rarity: "Uncommon",
};
const [location, rotation] = wfcdDrop.location.split(", Rotation ");
const drop = { location, rotation, chance: wfcdDrop.chance };
const rotationHint = "Rotation is the reward tier for a stage of an endless mission (A, B, C).";
const dropLocations = [
  drop,
  { location: "Void/Hepit (Capture)", chance: 12.345 },
  { location: "Cetus Bounty", chance: 10 },
  { location: "Fourth", chance: 5 },
  { location: "Fifth", chance: 1 },
];

describe("formatRelicDropLocation", () => {
  it("keeps mission details separate from the compact label", () => {
    expect(formatRelicDropLocation(drop, t)).toEqual({
      node: "Phalan",
      planet: "Eris",
      mission: "Interception",
      label: "Phalan (Eris) · Rot C · 14.29%",
    });
  });

  it("parses the planet from a bundled Void Storm source", () => {
    expect(
      formatRelicDropLocation({ location: "Void Storm (Veil Proxima)", chance: 2.5 }, t),
    ).toEqual({
      node: "Void Storm",
      planet: "Veil Proxima",
      mission: "",
      label: "Void Storm (Veil Proxima) · 2.5%",
    });
  });

  it("keeps the region in the label of a prefixed Deimos source", () => {
    const location = "Dark Refractory, Deimos/Recall: Dactolyst (The Perita Rebellion)";
    expect(formatRelicDropLocation({ location, chance: 10 }, t)).toEqual({
      node: "Recall: Dactolyst",
      planet: "Deimos",
      mission: "The Perita Rebellion",
      label: "Dark Refractory, Recall: Dactolyst (Deimos) · 10%",
    });
  });

  it.each([
    "Cetus Bounty",
    "Faceoff: Single Squad (Steel Path)",
    "Void/Hepit",
    "Lua/ (Defense)",
    "",
  ])("preserves unrecognized source %j without a rotation", (location) => {
    expect(formatRelicDropLocation({ location, chance: 10 }, t)).toEqual({
      node: location,
      planet: "",
      mission: "",
      label: location + " · 10%",
    });
  });
});

describe("relicFarmSummary", () => {
  it.each([false, undefined, true])("hides stale vaulted drops with stock %s", (stock) => {
    const summary = relicFarmSummary({ vaulted: true, dropLocations }, stock, 3);
    expect(summary).toEqual({ kind: "vaulted", varzia: stock === true });
    const status = "Not farmable now" + (stock ? " · Varzia sells it this week" : "");
    expect(relicFarmLine(summary, t)).toBe(status);
    expect(relicFarmTooltip(summary, t)).toBe("Where to farm\n" + status);
  });

  it("handles missing and empty locations", () => {
    for (const group of [{}, { dropLocations: [] }]) {
      const summary = relicFarmSummary(group, undefined, 3);
      expect(relicFarmLine(summary, t)).toBe("No drop location known");
      expect(summary).toEqual({ kind: "unknown" });
      expect(relicFarmTooltip(summary, t)).toBe("Where to farm\nNo drop location known");
    }
  });

  it.each([
    [1, ""],
    [2, " +1 more"],
    [3, " +2 more"],
    [5, " +4 more"],
  ] as const)("counts all sources after the best of %i inline", (size, suffix) => {
    const summary = relicFarmSummary({ dropLocations: dropLocations.slice(0, size) }, false, 3);
    expect(relicFarmLine(summary, t)).toBe("Phalan (Eris) · Rot C · 14.29%" + suffix);
  });

  it("lists the top three and counts the remaining sources", () => {
    const summary = relicFarmSummary({ dropLocations }, false, 3);
    expect(summary).toMatchObject({ kind: "locations", shown: dropLocations.slice(0, 3), more: 2 });
    expect(relicFarmTooltip(summary, t)).toBe(
      `Where to farm\nPhalan (Eris) · Rot C · 14.29%\nHepit (Void) · 12.35%\nCetus Bounty · 10%\n+2 more\n${rotationHint}`,
    );
  });

  it("counts sources past the storage cap in the planner and modal", () => {
    const group = { dropLocations, dropLocationTotal: 82 };
    const planner = relicFarmSummary(group, undefined, 3);
    expect(relicFarmLine(planner, t)).toContain("+81 more");
    expect(relicFarmTooltip(planner, t)).toContain("\n+79 more\n");
    expect(relicFarmSummary(group, undefined)).toMatchObject({
      kind: "locations",
      shown: dropLocations,
      more: 77,
    });
  });

  it("labels older data in the line and tooltip and puts the rotation hint last", () => {
    const summary = relicFarmSummary({ dropLocations, dropLocationsOutdated: true }, false, 1);
    expect(relicFarmLine(summary, t)).toBe("Phalan (Eris) · Rot C · 14.29% +4 more · older data");
    expect(relicFarmTooltip(summary, t)).toContain(
      `\nFrom older game data, may have changed\n${rotationHint}`,
    );
  });

  it("omits the rotation hint when only an unlisted source has a rotation", () => {
    const summary = relicFarmSummary({ dropLocations: [dropLocations[1], drop] }, false, 1);
    expect(relicFarmTooltip(summary, t)).toBe("Where to farm\nHepit (Void) · 12.35%\n+1 more");
  });
});

describe("relicVarziaHint", () => {
  it("gives a vaulted relic Varzia sells the detail window's farm line", () => {
    const hint = relicVarziaHint({ vaulted: true }, true, t);
    expect(hint).toBe("Not farmable now · Varzia sells it this week");
    expect(hint).toBe(relicFarmLine(relicFarmSummary({ vaulted: true }, true), t));
  });

  it("stays empty when Varzia does not sell it or its stock is unknown", () => {
    expect(relicVarziaHint({ vaulted: true }, false, t)).toBeNull();
    expect(relicVarziaHint({ vaulted: true }, undefined, t)).toBeNull();
  });

  it("stays empty for an unvaulted relic even if Varzia lists it", () => {
    expect(relicVarziaHint({ vaulted: false, dropLocations }, true, t)).toBeNull();
  });
});
