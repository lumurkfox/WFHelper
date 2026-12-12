import { describe, expect, it } from "vitest";

import { relicQualityForMode } from "../../../../config/shared/relicPlannerView.js";
import { defaultSortDirection } from "../../../../src/lib/filters.js";
import {
  buildRelicNeeds,
  effectiveRelicSortMode,
  formatNeedChance,
  relicNeedMetrics,
  varziaRelicKeysFromWorldState,
} from "../../../../src/lib/relic/relicNeed.js";
import type { RelicGroup } from "../../../../src/types/relics.js";

function group(key: string, vaulted: boolean, ...names: string[]): RelicGroup {
  const rewards = names.map((name) => ({
    name,
    uniqueName: name === "Barrel" ? "/Barrel" : null,
    rarity: "Rare",
    chance: 2,
    urlName: null,
    ducats: 100,
  }));
  return {
    key,
    name: key,
    tier: "Lith",
    code: key,
    imageUrl: null,
    vaulted,
    qualities: {
      intact: { uniqueName: "/" + key, rewards },
      radiant: { uniqueName: null, rewards },
    },
  };
}

describe("Varzia stock", () => {
  const db = {
    groups: { sold: group("sold", true, "Barrel") },
    byUniqueName: { "/sold": { groupKey: "sold", quality: "intact" as const } },
  };

  it("returns null while world state is missing", () => {
    expect(varziaRelicKeysFromWorldState(db, null)).toBeNull();
  });

  it("returns null when world state has no Varzia trader", () => {
    expect(varziaRelicKeysFromWorldState(db, {})).toBeNull();
  });

  it("returns null for the fallback world state", () => {
    expect(varziaRelicKeysFromWorldState(db, { vaultTrader: null })).toBeNull();
  });

  it("returns matching relic group keys from Varzia's inventory", () => {
    expect(
      varziaRelicKeysFromWorldState(db, {
        vaultTrader: { inventory: [{ uniqueName: "/sold" }, {}, { uniqueName: "/unknown" }] },
      }),
    ).toEqual(new Set(["sold"]));
  });
});

describe("relic need sort", () => {
  it("uses current Varzia stock for both the sold relic and other sources", () => {
    const groups = {
      sold: group("sold", true, "Barrel", "Owned"),
      other: group("other", true, "Barrel"),
      rare: group("rare", true, "Barrel", "Stock"),
      live: group("live", false, "Grip"),
      empty: group("empty", false, "Owned"),
    };
    const needed = ({ name }: { name: string }) => name !== "Owned";
    const needs = buildRelicNeeds(Object.values(groups), needed, new Set(["sold"]));
    expect(needs.get("sold")).toEqual({ keys: new Set(["/Barrel"]), level: "farmable" });
    expect(needs.get("other")?.level).toBe("alsoUnvaulted");
    expect(needs.get("rare")).toEqual({ keys: new Set(["/Barrel", "Stock"]), level: "vaultOnly" });
    expect(needs.get("live")?.level).toBe("farmable");
    expect(needs.get("empty")).toEqual({ keys: new Set(), level: null });
    expect(buildRelicNeeds(Object.values(groups), needed, new Set()).get("other")?.level).toBe(
      "vaultOnly",
    );
  });

  it("omits both need metrics for an unowned relic in owned quality mode", () => {
    const relic = group("rare", true, "Barrel");
    const needs = buildRelicNeeds([relic], () => true, new Set());
    const need = needs.get(relic.key);

    expect(relicNeedMetrics(relic, relicQualityForMode("owned", {}), need, 1)).toEqual({
      needLevel: null,
      needChance: null,
    });
    expect(relicNeedMetrics(relic, relicQualityForMode("owned", { intact: 1 }), need, 1)).toEqual({
      needLevel: "vaultOnly",
      needChance: expect.closeTo(0.02),
    });
  });

  it("starts descending and falls back only while inventory is missing", () => {
    expect(defaultSortDirection("need")).toBe("desc");
    expect(effectiveRelicSortMode("need", false)).toBe("tier");
    expect(effectiveRelicSortMode("need", true)).toBe("need");
    expect(effectiveRelicSortMode("owned", false)).toBe("owned");
  });

  it("reserves 100% for a guaranteed drop", () => {
    expect(formatNeedChance(0.0049)).toBe("<1%");
    expect(formatNeedChance(0.005)).toBe("1%");
    expect(formatNeedChance(0.517)).toBe("52%");
    expect(formatNeedChance(0.9999)).toBe("99%");
    expect(formatNeedChance(1)).toBe("100%");
  });
});
