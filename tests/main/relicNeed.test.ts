import { describe, expect, it } from "vitest";

import {
  availableRewardKeys,
  needChance,
  relicNeedLevel,
  relicRewardNeedKey,
} from "../../config/shared/relicNeed.js";

describe("reward identity", () => {
  it("prefers the item path and falls back to the trimmed name", () => {
    const name = "  Frost Prime Systems  ";
    expect(relicRewardNeedKey({ name, uniqueName: "/FrostSystems" })).toBe("/FrostSystems");
    for (const uniqueName of [null, undefined, "", "  "]) {
      expect(relicRewardNeedKey({ name, uniqueName })).toBe(name.trim());
    }
  });
});

describe("need chance", () => {
  const rewards = [
    { chance: 10, needed: true },
    { chance: 15, needed: true },
    { chance: 75, needed: false },
  ];
  const isNeeded = (reward: (typeof rewards)[number]) => reward.needed;

  it("sums only needed drops and treats an empty squad as solo", () => {
    expect(needChance(rewards, isNeeded, 1)).toBeCloseTo(0.25);
    expect(needChance(rewards, isNeeded, 0)).toBeCloseTo(0.25);
  });

  it("counts at least one needed drop across four rolls", () => {
    expect(needChance(rewards, isNeeded, 4)).toBeCloseTo(0.68359375);
  });

  it("distinguishes no need from a needed drop with zero chance", () => {
    expect(needChance(rewards, () => false, 1)).toBeNull();
    expect(needChance([{ chance: 0 }], () => true, 1)).toBe(0);
  });

  it("caps the combined chance before squad rolls", () => {
    expect(needChance([{ chance: 80 }, { chance: 40 }], () => true, 4)).toBe(1);
  });
});

describe("relic scarcity", () => {
  const frost = { name: "Frost Prime Systems", uniqueName: "/FrostSystems" };
  const exclusive = { name: "Vaulted part" };
  const resurgence = { name: "Resurgence part" };
  const vaulted = { vaulted: true, qualities: { intact: { rewards: [frost, exclusive] } } };
  const open = {
    vaulted: false,
    qualities: { intact: { rewards: [] }, radiant: { rewards: [frost] } },
  };
  const trader = { vaulted: true, qualities: { intact: { rewards: [resurgence] } } };
  const varzia = new Set([trader]);
  const isAvailable = (group: typeof vaulted | typeof open | typeof trader) =>
    !group.vaulted || varzia.has(group);
  const available = availableRewardKeys([vaulted, open, trader], isAvailable);

  it("distinguishes vaulted and farmable sources of the same part", () => {
    expect(relicNeedLevel(isAvailable(vaulted), [frost.uniqueName], available)).toBe(
      "alsoUnvaulted",
    );
    expect(relicNeedLevel(isAvailable(open), [frost.uniqueName], available)).toBe("farmable");
  });

  it("counts Varzia stock as available for this relic and other sources", () => {
    expect(relicNeedLevel(isAvailable(trader), [resurgence.name], available)).toBe("farmable");
    expect(available.has(resurgence.name)).toBe(true);
  });

  it("keeps the rarest need across rewards", () => {
    expect(relicNeedLevel(false, [exclusive.name], available)).toBe("vaultOnly");
    expect(relicNeedLevel(false, [frost.uniqueName, exclusive.name], available)).toBe("vaultOnly");
    expect(relicNeedLevel(true, [], available)).toBeNull();
    expect(relicNeedLevel(false, [], available)).toBeNull();
  });
});
