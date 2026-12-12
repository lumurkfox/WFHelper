import { get } from "svelte/store";
import { describe, expect, it } from "vitest";

import { tr } from "../../../../src/lib/i18n.js";
import {
  formatRelicDropLocation,
  relicFarmLine,
  relicFarmSummary,
  relicFarmTooltip,
} from "../../../../src/lib/relic/relicDropLocations.js";

const t = get(tr);
const drop = { location: "Lua/Apollo (Disruption)", rotation: "C", chance: 14.3 };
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
      node: "Apollo",
      planet: "Lua",
      mission: "Disruption",
      label: "Apollo (Lua) · Rot C · 14.3%",
    });
  });

  it.each(["Cetus Bounty", "Void/Hepit", "Lua/ (Defense)", ""])(
    "preserves unrecognized source %j without a rotation",
    (location) => {
      expect(formatRelicDropLocation({ location, chance: 10 }, t)).toEqual({
        node: location,
        planet: "",
        mission: "",
        label: location + " · 10%",
      });
    },
  );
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
    expect(relicFarmLine(summary, t)).toBe("Apollo (Lua) · Rot C · 14.3%" + suffix);
  });

  it("lists the top three and counts the remaining sources", () => {
    const summary = relicFarmSummary({ dropLocations }, false, 3);
    expect(summary).toEqual({ kind: "locations", shown: dropLocations.slice(0, 3), more: 2 });
    expect(relicFarmTooltip(summary, t)).toBe(
      "Where to farm\nApollo (Lua) · Rot C · 14.3%\nHepit (Void) · 12.35%\nCetus Bounty · 10%\n+2 more",
    );
  });

  it("shows every source in the modal", () => {
    expect(relicFarmSummary({ dropLocations }, undefined)).toEqual({
      kind: "locations",
      shown: dropLocations,
      more: 0,
    });
  });
});
