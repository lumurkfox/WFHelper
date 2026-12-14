import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  resetItemSetCacheForTest,
  fetchItemSet,
  findCachedSetMember,
  getCachedItemSet,
  parseItemSet,
  setsFromParts,
  settledItemSet,
  shortPartLabels,
  slugCandidatesFromItemName,
} from "../../../../src/lib/wfm/itemSet.js";

function member(slug: string, name: string, quantityInSet?: number, setRoot = false) {
  return {
    id: `${slug}-id`,
    slug,
    gameRef: `/Lotus/${slug}`,
    setRoot,
    ...(quantityInSet === undefined ? {} : { quantityInSet }),
    i18n: { en: { name, thumb: `items/images/en/thumbs/${slug}.png` } },
  };
}

const BO_PRIME = {
  data: {
    id: "bo",
    items: [
      member("bo_prime_set", "Bo Prime Set", undefined, true),
      member("bo_prime_blueprint", "Bo Prime Blueprint", 1),
      member("bo_prime_handle", "Bo Prime Handle", 1),
      member("bo_prime_ornament", "Bo Prime Ornament", 2),
    ],
  },
};

function setOf(answer: ReturnType<typeof parseItemSet>) {
  return answer.kind === "set" ? answer.set : null;
}

describe("parseItemSet", () => {
  it("puts the set first and keeps each part's quantity", () => {
    const set = setOf(parseItemSet(BO_PRIME, "bo_prime_handle"));

    expect(set?.setSlug).toBe("bo_prime_set");
    expect(set?.members.map((entry) => [entry.slug, entry.quantityInSet, entry.isRoot])).toEqual([
      ["bo_prime_set", 1, true],
      ["bo_prime_blueprint", 1, false],
      ["bo_prime_handle", 1, false],
      ["bo_prime_ornament", 2, false],
    ]);
    expect(set?.members[1].thumb).toContain("bo_prime_blueprint.png");
    expect(set?.members[1].gameRef).toBe("/Lotus/bo_prime_blueprint");
  });

  it("finds the root wherever warframe.market lists it", () => {
    const items = [...BO_PRIME.data.items.slice(1), BO_PRIME.data.items[0]];

    expect(setOf(parseItemSet({ data: { items } }, "bo_prime_set"))?.members[0].slug).toBe(
      "bo_prime_set",
    );
  });

  it("calls only a lone item no set", () => {
    const forma = { data: { items: [member("forma_blueprint", "Forma", 1)] } };

    expect(parseItemSet(forma, "forma_blueprint")).toEqual({ kind: "not-set" });
  });

  it("does not trust a rootless list, two roots or a root with one part", () => {
    const malformed = { kind: "malformed" };
    const twoRoots = [
      ...BO_PRIME.data.items,
      member("bo_prime_kit", "Bo Prime Kit", undefined, true),
    ];
    const onePart = BO_PRIME.data.items.slice(0, 2);

    expect(
      parseItemSet({ data: { items: BO_PRIME.data.items.slice(1) } }, "bo_prime_handle"),
    ).toEqual(malformed);
    expect(parseItemSet({ data: { items: twoRoots } }, "bo_prime_set")).toEqual(malformed);
    expect(parseItemSet({ data: { items: onePart } }, "bo_prime_set")).toEqual(malformed);
  });

  it("does not trust a body the slug is missing from, a bad part or a repeated slug", () => {
    const badPart = [...BO_PRIME.data.items.slice(0, 3), member("bo_prime_ornament", "Ornament")];
    const repeatedPart = [...BO_PRIME.data.items, member("bo_prime_handle", "Bo Prime Handle", 1)];
    const rootAsPart = [...BO_PRIME.data.items, member("bo_prime_set", "Bo Prime Set", 1)];
    const malformed = { kind: "malformed" };

    expect(parseItemSet(BO_PRIME, "ash_prime_set")).toEqual(malformed);
    expect(parseItemSet({ data: { items: badPart } }, "bo_prime_set")).toEqual(malformed);
    expect(parseItemSet({ data: { items: repeatedPart } }, "bo_prime_set")).toEqual(malformed);
    expect(parseItemSet({ data: { items: rootAsPart } }, "bo_prime_set")).toEqual(malformed);
    expect(parseItemSet({ data: null }, "bo_prime_set")).toEqual(malformed);
    // A sibling slug Browse cannot load is as untrustworthy as a missing one.
    for (const slug of [" ", "Bo Prime Handle", "bo prime handle"]) {
      const items = [...BO_PRIME.data.items, member(slug, "Odd", 1)];
      expect(parseItemSet({ data: { items } }, "bo_prime_set")).toEqual(malformed);
    }
    expect(parseItemSet(null, "bo_prime_set")).toEqual(malformed);
  });
});

describe("fetchItemSet", () => {
  let wfmPublicGet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetItemSetCacheForTest();
    wfmPublicGet = vi.fn();
    vi.stubGlobal("window", { api: { wfmPublicGet } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks once and answers every member of the set from the cache", async () => {
    wfmPublicGet.mockResolvedValue({ status: 200, body: BO_PRIME });

    const set = await fetchItemSet("bo_prime_handle");

    expect(wfmPublicGet).toHaveBeenCalledWith({ lookup: "set", slug: "bo_prime_handle" });
    expect(getCachedItemSet("bo_prime_set")).toBe(set);
    expect(getCachedItemSet("bo_prime_ornament")).toBe(set);
    await expect(fetchItemSet("bo_prime_blueprint")).resolves.toBe(set);
    expect(wfmPublicGet).toHaveBeenCalledTimes(1);
  });

  it("remembers an item that is in no set", async () => {
    wfmPublicGet.mockResolvedValue({ status: 404, body: null });

    await expect(fetchItemSet("forma_blueprint")).resolves.toBe(null);
    await expect(fetchItemSet("forma_blueprint")).resolves.toBe(null);
    expect(wfmPublicGet).toHaveBeenCalledTimes(1);
  });

  it("remembers a well-formed lone item", async () => {
    wfmPublicGet.mockResolvedValue({
      status: 200,
      body: { data: { items: [member("forma_blueprint", "Forma", 1)] } },
    });

    await expect(fetchItemSet("forma_blueprint")).resolves.toBe(null);
    await expect(fetchItemSet("forma_blueprint")).resolves.toBe(null);
    expect(wfmPublicGet).toHaveBeenCalledTimes(1);
  });

  it("asks again after a block, a garbled body or a contradictory one", async () => {
    const twoRoots = [
      ...BO_PRIME.data.items,
      member("bo_prime_kit", "Bo Prime Kit", undefined, true),
    ];
    wfmPublicGet
      .mockResolvedValueOnce({ status: 403, body: "<html>blocked</html>" })
      .mockResolvedValueOnce({ status: 200, body: { data: { items: "nope" } } })
      .mockResolvedValueOnce({ status: 200, body: { data: { items: twoRoots } } })
      .mockResolvedValueOnce({ status: 200, body: BO_PRIME });

    await expect(fetchItemSet("bo_prime_set")).resolves.toBe(null);
    await expect(fetchItemSet("bo_prime_set")).resolves.toBe(null);
    await expect(fetchItemSet("bo_prime_set")).resolves.toBe(null);
    await expect(fetchItemSet("bo_prime_set")).resolves.not.toBe(null);
    expect(wfmPublicGet).toHaveBeenCalledTimes(4);
  });

  it("finds a member of a set seen earlier by its name", async () => {
    wfmPublicGet.mockResolvedValue({ status: 200, body: BO_PRIME });
    expect(findCachedSetMember("bo prime ornament")).toBe(null);

    await fetchItemSet("bo_prime_set");

    expect(findCachedSetMember("bo prime ornament")?.slug).toBe("bo_prime_ornament");
    expect(findCachedSetMember("ash prime set")).toBe(null);
  });

  it("asks again after warframe.market fails to answer", async () => {
    wfmPublicGet
      .mockResolvedValueOnce({ status: null, body: null })
      .mockResolvedValueOnce({ status: 429, body: null })
      .mockResolvedValueOnce({ status: 200, body: BO_PRIME });

    await expect(fetchItemSet("bo_prime_set")).resolves.toBe(null);
    await expect(fetchItemSet("bo_prime_set")).resolves.toBe(null);
    await expect(fetchItemSet("bo_prime_set")).resolves.not.toBe(null);
    expect(wfmPublicGet).toHaveBeenCalledTimes(3);
  });

  it("shares one request between overlapping calls", async () => {
    wfmPublicGet.mockResolvedValue({ status: 200, body: BO_PRIME });

    const [first, second] = await Promise.all([
      fetchItemSet("bo_prime_set"),
      fetchItemSet("bo_prime_set"),
    ]);

    expect(first).toBe(second);
    expect(wfmPublicGet).toHaveBeenCalledTimes(1);
  });
});

describe("settledItemSet", () => {
  let wfmPublicGet: ReturnType<typeof vi.fn>;

  function deferred() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((done) => (resolve = done));
    return { promise, resolve };
  }

  beforeEach(() => {
    resetItemSetCacheForTest();
    wfmPublicGet = vi.fn();
    vi.stubGlobal("window", { api: { wfmPublicGet } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Picks A, then B before A answers, as Browse does; returns what Browse shows. */
  async function pickTwo(order: "a-first" | "b-first"): Promise<unknown> {
    const a = deferred();
    const b = deferred();
    wfmPublicGet.mockImplementation(({ slug }: { slug: string }) =>
      slug === "bo_prime_handle" ? a.promise : b.promise,
    );
    let shown: ReturnType<typeof settledItemSet> = null;
    const selected = "bo_prime_ornament";
    const settle = (slug: string) => (set: Awaited<ReturnType<typeof fetchItemSet>>) => {
      shown = settledItemSet(selected, slug, set, shown);
    };
    const first = fetchItemSet("bo_prime_handle").then(settle("bo_prime_handle"));
    const second = fetchItemSet("bo_prime_ornament").then(settle("bo_prime_ornament"));
    if (order === "a-first") {
      a.resolve({ status: 200, body: BO_PRIME });
      await first;
      b.resolve({ status: null, body: null });
      await second;
    } else {
      b.resolve({ status: null, body: null });
      await second;
      a.resolve({ status: 200, body: BO_PRIME });
      await first;
    }
    return shown;
  }

  it("keeps the set a sibling found when the selected item's own lookup fails", async () => {
    expect(await pickTwo("a-first")).toMatchObject({ setSlug: "bo_prime_set" });
  });

  it("shows the set a sibling finds after the selected item's lookup failed", async () => {
    expect(await pickTwo("b-first")).toMatchObject({ setSlug: "bo_prime_set" });
  });

  it("keeps what is shown when nothing is selected", () => {
    expect(settledItemSet(null, "x", null, null)).toBe(null);
  });
});

describe("setsFromParts", () => {
  it("counts whole sets from the scarcest part", () => {
    expect(
      setsFromParts([
        { owned: 3, quantityInSet: 1 },
        { owned: 5, quantityInSet: 2 },
        { owned: 2, quantityInSet: 1 },
      ]),
    ).toBe(2);
    expect(
      setsFromParts([
        { owned: 1, quantityInSet: 2 },
        { owned: 4, quantityInSet: 1 },
      ]),
    ).toBe(0);
    expect(setsFromParts([])).toBe(0);
  });
});

describe("slugCandidatesFromItemName", () => {
  it("spells a name the way warframe.market slugs it", () => {
    expect(slugCandidatesFromItemName("Banshee Prime Chassis Blueprint")).toEqual([
      "banshee_prime_chassis_blueprint",
    ]);
    expect(slugCandidatesFromItemName("  Chuggin' Along Sixpack ")).toEqual([
      "chuggin_along_sixpack",
    ]);
  });

  it('tries the "and" spelling of an ampersand first', () => {
    expect(slugCandidatesFromItemName("Silva & Aegis Prime Set")).toEqual([
      "silva_and_aegis_prime_set",
      "silva_aegis_prime_set",
    ]);
  });

  it("offers nothing for a name with no letters or digits", () => {
    expect(slugCandidatesFromItemName("  &  ")).toEqual(["and"]);
    expect(slugCandidatesFromItemName("!!!")).toEqual([]);
  });
});

describe("shortPartLabels", () => {
  it("drops the words every part shares", () => {
    expect(
      shortPartLabels([
        "Banshee Prime Blueprint",
        "Banshee Prime Chassis Blueprint",
        "Banshee Prime Neuroptics Blueprint",
      ]),
    ).toEqual(["Blueprint", "Chassis Blueprint", "Neuroptics Blueprint"]);
  });

  it("stops at the first word the parts disagree on", () => {
    expect(
      shortPartLabels([
        "Kavasa Prime Band",
        "Kavasa Prime Buckle",
        "Kavasa Prime Kubrow Collar Blueprint",
      ]),
    ).toEqual(["Band", "Buckle", "Kubrow Collar Blueprint"]);
  });

  it("keeps full labels when stripping would empty one or nothing is shared", () => {
    expect(shortPartLabels(["Akbronco Prime", "Akbronco Prime Link"])).toEqual([
      "Akbronco Prime",
      "Akbronco Prime Link",
    ]);
    expect(shortPartLabels(["Bronco Prime Barrel", "Akbronco Link"])).toEqual([
      "Bronco Prime Barrel",
      "Akbronco Link",
    ]);
    expect(shortPartLabels(["Solo"])).toEqual(["Solo"]);
  });
});
