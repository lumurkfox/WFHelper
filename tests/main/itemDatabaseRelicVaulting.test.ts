import { beforeAll, describe, expect, it, vi } from "vitest";

const relics = vi.hoisted(() => {
  const relic = (name: string, vaulted: boolean, drops: unknown[]) => ({
    uniqueName: `/Lotus/Types/Game/Projections/Test${name.replace(/ /g, "")}`,
    name,
    category: "Relics",
    vaulted,
    drops,
  });
  const oneDrop = [{ location: "Void/Hepit", chance: 0.1 }];
  return [
    // A non-refinement row that keeps drops must not make the refinements read as droppable.
    relic("Requiem Eterna Relic", true, [...oneDrop, { location: "Void/Ukko", chance: 0.1 }]),
    relic("Lith A1 Intact", false, []),
    relic("Meso B2 Intact", true, []),
  ];
});

vi.mock("../../services/bundledGameData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/bundledGameData")>()),
  readWfcdItems: () => relics,
}));

import * as itemDb from "../../services/itemDatabase";

describe("itemDatabase relic vaulting without refinement drop data", () => {
  beforeAll(() => {
    itemDb.buildDatabase();
  });

  it("follows the vaulted flag instead of vaulting every refinement", () => {
    expect(itemDb.lookupItem(relics[1].uniqueName)?.vaulted).toBe(false);
    expect(itemDb.lookupItem(relics[2].uniqueName)?.vaulted).toBe(true);
  });

  it("keeps a flagged-vaulted row that lists its own drops unvaulted", () => {
    // Requiem Eterna is flagged vaulted in @wfcd/items yet drops from Kuva Flood and Kuva Siphon.
    expect(itemDb.lookupItem(relics[0].uniqueName)?.vaulted).toBe(false);
  });
});
