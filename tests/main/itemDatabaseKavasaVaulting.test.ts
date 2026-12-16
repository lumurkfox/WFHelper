import { beforeEach, describe, expect, it } from "vitest";
import * as itemDb from "../../services/itemDatabase";
import { getRelicRewardItems } from "../../services/relicService";

// The collar's parent sits in a category WFCD does not load, so only the recipe links it.
const COLLAR = "/Lotus/Upgrades/Skins/Kubrows/Collars/PrimeKubrowCollarA";
const BAND = "/Lotus/Types/Recipes/Kubrow/Collars/PrimeKubrowCollarABandComponent";
const BUCKLE = "/Lotus/Types/Recipes/Kubrow/Collars/PrimeKubrowCollarABuckleComponent";
const BLUEPRINT = "/Lotus/Types/Recipes/Kubrow/Collars/PrimeKubrowCollarABlueprint";

const reward = (uniqueName: string, name: string, vaulted: boolean) => ({
  name,
  uniqueName,
  vaulted,
});

describe("itemDatabase Kavasa Prime Kubrow Collar vaulting (bundled data)", () => {
  beforeEach(() => {
    itemDb.buildDatabase();
  });

  it("starts unvaulted", () => {
    for (const id of [COLLAR, BAND, BUCKLE, BLUEPRINT]) {
      expect(itemDb.lookupItem(id)?.vaulted).toBe(false);
    }
  });

  it("vaults the parts and the collar when every part is vaulted", () => {
    itemDb.applyRelicRewardVaulting([
      reward(BAND, "Kavasa Prime Band", true),
      reward(BUCKLE, "Kavasa Prime Buckle", true),
      reward(BLUEPRINT, "Kavasa Prime Kubrow Collar Blueprint", true),
    ]);
    for (const id of [COLLAR, BAND, BUCKLE, BLUEPRINT]) {
      expect(itemDb.lookupItem(id)?.vaulted).toBe(true);
    }
    itemDb.applyRelicRewardVaulting([]);
    expect(itemDb.lookupItem(COLLAR)?.vaulted).toBe(false);
  });

  it("keeps the collar unvaulted while one part drops", () => {
    itemDb.applyRelicRewardVaulting([
      reward(BAND, "Kavasa Prime Band", true),
      reward(BUCKLE, "Kavasa Prime Buckle", false),
      reward(BLUEPRINT, "Kavasa Prime Kubrow Collar Blueprint", true),
    ]);
    expect(itemDb.lookupItem(BAND)?.vaulted).toBe(true);
    expect(itemDb.lookupItem(BUCKLE)?.vaulted).toBe(false);
    expect(itemDb.lookupItem(COLLAR)?.vaulted).toBe(false);
  });

  it("follows the relic planner rewards", () => {
    const rewards = getRelicRewardItems().filter((r) =>
      [BAND, BUCKLE, BLUEPRINT].includes(r.uniqueName ?? ""),
    );
    expect(rewards).toHaveLength(3);
    itemDb.applyRelicRewardVaulting(getRelicRewardItems());
    for (const r of rewards) expect(itemDb.lookupItem(r.uniqueName!)?.vaulted).toBe(r.vaulted);
    expect(itemDb.lookupItem(COLLAR)?.vaulted).toBe(rewards.every((r) => r.vaulted));
  });
});
