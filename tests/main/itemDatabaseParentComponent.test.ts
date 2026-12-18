import { beforeEach, describe, expect, it, vi } from "vitest";

const CLAMP = "/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem";

const wfcd = vi.hoisted(() => ({ rows: [] as unknown[] }));

// WFCD only: no DE tables, so the standalone row is the only source for the resource.
vi.mock("../../services/bundledGameData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/bundledGameData")>()),
  readPepExport: () => undefined,
  readPepDict: () => undefined,
  readWfcdItems: () => wfcd.rows,
}));

import * as itemDb from "../../services/itemDatabase";
import { isRecipeResource } from "../../src/lib/inventory/partConsumers";

const parent = {
  uniqueName: "/Lotus/Powersuits/PaxDuviricus/PaxDuviricus",
  name: "Kullervo",
  category: "Warframes",
  type: "Warframe",
  masterable: true,
  components: [{ uniqueName: CLAMP, name: "Pathos Clamp", itemCount: 10 }],
};
const clamp = {
  uniqueName: CLAMP,
  name: "Pathos Clamp",
  category: "Resources",
  type: "Resource",
  masterable: false,
  tradable: false,
};

function buildWith(rows: unknown[]): void {
  wfcd.rows = rows;
  itemDb.buildDatabase();
}

describe("a resource the WFCD parent list reaches before its own row", () => {
  beforeEach(() => {
    wfcd.rows = [];
  });

  it("takes the standalone category and type when the parent sorts first", () => {
    // readWfcdItems sorts by name, so Kullervo is processed before Pathos Clamp.
    buildWith([parent, clamp]);

    const entry = itemDb.lookupItem(CLAMP);
    expect(entry?.category).toBe("Resources");
    expect(entry?.type).toBe("Resource");
    // The part link to the parent survives the merge.
    expect(entry?.componentOf).toBe(parent.uniqueName);
  });

  it("reads as a recipe resource in the renderer lookup", () => {
    buildWith([parent, clamp]);

    const { category, type, masterable, isBuildComponent } = itemDb.getRendererLookup()[CLAMP];
    const entry = { name: "Pathos Clamp", category, type, masterable, isBuildComponent };
    expect(isRecipeResource(CLAMP, entry)).toBe(true);
  });

  it("ends the same when the resource sorts first", () => {
    buildWith([clamp, parent]);

    const entry = itemDb.lookupItem(CLAMP);
    expect(entry?.category).toBe("Resources");
    expect(entry?.type).toBe("Resource");
  });

  it("keeps the parent's part label when no standalone row exists", () => {
    buildWith([parent]);

    const entry = itemDb.lookupItem(CLAMP);
    expect(entry?.category).toBe("Warframes");
    expect(entry?.type).toBe("Pathos Clamp Part");
  });
});
