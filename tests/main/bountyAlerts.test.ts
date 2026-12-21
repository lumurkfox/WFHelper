import { describe, expect, it } from "vitest";

import {
  applyBountyAlertChange,
  bountyJobKey,
  canonicalSyndicateKey,
  collectBountyAlertHits,
  createBountyAlertMemory,
  formatBountyAlertBody,
  isPredictedBountyBoard,
  normaliseBountyAlerts,
  normaliseChallengeName,
  syndicateDisplayName,
  type BountyAlert,
} from "../../config/shared/bountyAlerts";
import {
  bountyAlertChangeFor,
  bountyBoardLabelKey,
  bountyStanding,
  findBountyAlert,
  isRetiredBountyWatch,
  steelPathLevels,
  watchedBountyCount,
} from "../../src/lib/world/bountyAlerts";

const hex = { syndicate: "The Hex", syndicateKey: "HexSyndicate" };
// An identifiable bounty no test watches, to prime a board with.
const primer = {
  type: "Exterminate",
  challenge: "/Lotus/Types/Challenges/Vania/VaniaDestroyPropsEasy",
};
const safeCracker = {
  type: "Survival",
  challenge: "/Lotus/Types/Challenges/Vania/VaniaSafeCracker",
  challengeDesc: "Crack 3 safes",
  enemyLevels: [95, 100],
};

describe("normaliseChallengeName", () => {
  it("drops the difficulty so every tier of a challenge is one bounty", () => {
    expect(normaliseChallengeName("/a/ZarimanKillCorpusHardChallenge")).toBe("ZarimanKillCorpus");
    expect(normaliseChallengeName("/a/EntratiLabKillMurmurEasyChallenge")).toBe(
      "EntratiLabKillMurmur",
    );
    expect(normaliseChallengeName("/a/TauKillEximusVeryHardChallenge")).toBe("TauKillEximus");
    expect(normaliseChallengeName("/a/VaniaDestroyHazardsNormal")).toBe("VaniaDestroyHazards");
    expect(normaliseChallengeName("/a/VaniaSafeCracker")).toBe("VaniaSafeCracker");
  });
});

describe("bountyJobKey", () => {
  it("keys seed bounties by challenge and free-roam bounties by job", () => {
    expect(bountyJobKey(safeCracker)).toBe("challenge:VaniaSafeCracker");
    expect(bountyJobKey({ jobType: "/Lotus/Types/Gameplay/Eidolon/Jobs/AttritionBountyCap" })).toBe(
      "job:/Lotus/Types/Gameplay/Eidolon/Jobs/AttritionBountyCap",
    );
    expect(bountyJobKey({ type: "Capture" })).toBeNull();
  });
});

describe("collectBountyAlertHits", () => {
  const NOW = Date.parse("2026-12-14T12:00:00.000Z");
  const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
  const alerts: BountyAlert[] = [
    {
      id: "a",
      syndicateKey: "HexSyndicate",
      jobKey: "challenge:VaniaSafeCracker",
      missionType: "Survival",
    },
  ];
  const board = (expiry: unknown, jobs: unknown[], syndicateKey = "HexSyndicate") => [
    { syndicate: "The Hex", syndicateKey, expiry, jobs },
  ];

  it("primes a board on its first poll, then rings once per rotation", () => {
    const memory = createBountyAlertMemory();
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toEqual([]);
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toEqual([]);
    const hits = collectBountyAlertHits(
      board(at(210), [safeCracker]),
      alerts,
      memory,
      NOW + 61 * 60_000,
    );
    expect(hits).toHaveLength(1);
    expect(formatBountyAlertBody(hits[0]!)).toBe("The Hex: Survival 95-100 - Crack 3 safes");
    expect(
      collectBountyAlertHits(board(at(210), [safeCracker]), alerts, memory, NOW + 62 * 60_000),
    ).toEqual([]);
  });

  it("primes a board that was missing at startup instead of ringing for it", () => {
    const memory = createBountyAlertMemory();
    // The oracle was down: the poll succeeded without the Hex board.
    expect(collectBountyAlertHits([], alerts, memory, NOW)).toEqual([]);
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toEqual([]);
    // A genuine rotation after that rings.
    expect(
      collectBountyAlertHits(board(at(210), [safeCracker]), alerts, memory, NOW + 61 * 60_000),
    ).toHaveLength(1);
  });

  it("does not let a fallback board with unidentifiable jobs prime the real one", () => {
    const memory = createBountyAlertMemory();
    const typeOnly = [
      {
        syndicate: "The Hex",
        syndicateKey: "The Hex",
        expiry: at(60),
        jobs: [{ type: "Survival" }],
      },
    ];
    // One poll carries both: the fallback's type-only board, then the oracle's.
    expect(
      collectBountyAlertHits([...typeOnly, ...board(at(60), [safeCracker])], alerts, memory, NOW),
    ).toEqual([]);
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toEqual([]);
  });

  it("does not ring again when a board drops out and comes back", () => {
    const memory = createBountyAlertMemory();
    collectBountyAlertHits(board(at(60), [primer]), alerts, memory, NOW);
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toHaveLength(
      1,
    );
    expect(collectBountyAlertHits([], alerts, memory, NOW)).toEqual([]);
    expect(collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW)).toEqual([]);
  });

  it("skips boards without a future expiry, and forgets ended rotations", () => {
    const memory = createBountyAlertMemory();
    collectBountyAlertHits(board(at(60), [primer]), alerts, memory, NOW);
    for (const expiry of [undefined, "", "soon", at(0), at(-5)]) {
      expect(collectBountyAlertHits(board(expiry, [safeCracker]), alerts, memory, NOW)).toEqual([]);
    }
    expect(memory.seen.size).toBe(1);
    collectBountyAlertHits(board(at(60), [safeCracker]), alerts, memory, NOW);
    expect(memory.seen.size).toBe(2);
    collectBountyAlertHits([], alerts, memory, NOW + 60 * 60_000);
    expect(memory.seen.size).toBe(0);
  });

  it("matches a board sent under its display name", () => {
    const memory = createBountyAlertMemory();
    collectBountyAlertHits(board(at(60), [primer], "The Hex"), alerts, memory, NOW);
    const hits = collectBountyAlertHits(
      board(at(60), [safeCracker], "The Hex"),
      alerts,
      memory,
      NOW,
    );
    expect(hits).toHaveLength(1);
  });

  it("ignores other boards, other challenges and malformed rows", () => {
    const memory = createBountyAlertMemory();
    const other = { ...safeCracker, challenge: "/Lotus/Types/Challenges/Vania/VaniaHighKillHard" };
    const boards = () => [
      ...board(at(60), [other, null, 3]),
      ...board(at(60), [safeCracker], "ZarimanSyndicate"),
      "junk",
    ];
    collectBountyAlertHits(board(at(60), [primer]), alerts, memory, NOW);
    collectBountyAlertHits(board(at(60), [primer], "ZarimanSyndicate"), alerts, memory, NOW);
    expect(collectBountyAlertHits(boards(), alerts, memory, NOW)).toEqual([]);
    expect(collectBountyAlertHits(null, alerts, memory, NOW)).toEqual([]);
  });

  it("names a free-roam job by its title when one is known", () => {
    const memory = createBountyAlertMemory();
    const capture = {
      type: "Capture Bounty",
      jobType: "/Lotus/Types/Gameplay/Eidolon/Jobs/CaptureBountyCapTwo",
      enemyLevels: [5, 15],
    };
    const rules: BountyAlert[] = [
      {
        id: "c",
        syndicateKey: "CetusSyndicate",
        jobKey: `job:${capture.jobType}`,
        missionType: "Capture Bounty",
      },
    ];
    const ostrons = (expiry: string, jobs: unknown[]) => [
      { syndicate: "Ostrons", syndicateKey: "CetusSyndicate", expiry, jobs },
    ];
    collectBountyAlertHits(ostrons(at(60), [primer]), rules, memory, NOW);
    const [hit] = collectBountyAlertHits(ostrons(at(60), [capture]), rules, memory, NOW);
    expect(formatBountyAlertBody(hit!, () => "Spy Catcher")).toBe("Ostrons: Spy Catcher 5-15");
    expect(formatBountyAlertBody(hit!)).toBe("Ostrons: Capture Bounty 5-15");
  });
});

describe("applyBountyAlertChange", () => {
  const change = {
    watch: true,
    syndicateKey: "The Hex",
    jobKey: "challenge:X",
    missionType: "Survival",
  };

  it("keeps a free-roam job's title so two jobs of one kind read differently", () => {
    const titles: Record<string, string> = {
      "/Jobs/A": "Ancient Healer",
      "/Jobs/B": "Grineer Base",
    };
    const free = { watch: true, syndicateKey: "CetusSyndicate", missionType: "Capture" };
    let list = applyBountyAlertChange(
      [],
      { ...free, jobKey: "job:/Jobs/A", jobType: "/Jobs/A" },
      (t) => titles[t] ?? null,
    );
    list = applyBountyAlertChange(
      list,
      { ...free, jobKey: "job:/Jobs/B", jobType: "/Jobs/B" },
      (t) => titles[t] ?? null,
    );
    expect(list.map((a) => a.jobTitle)).toEqual(["Ancient Healer", "Grineer Base"]);
    expect(normaliseBountyAlerts(list).map((a) => a.jobTitle)).toEqual([
      "Ancient Healer",
      "Grineer Base",
    ]);
    expect(applyBountyAlertChange([], change, () => "Unused")[0].jobTitle).toBeUndefined();
  });

  it("keeps each challenge's name, and removes one without the other", () => {
    const zariman = {
      watch: true,
      syndicateKey: "ZarimanSyndicate",
      missionType: "Exterminate",
      challengeDesc: "Kill 150 Enemies",
    };
    let list = applyBountyAlertChange([], {
      ...zariman,
      jobKey: "challenge:ZarimanKillCorpus",
      challengeName: "Repel the Corpus",
    });
    list = applyBountyAlertChange(list, {
      ...zariman,
      jobKey: "challenge:ZarimanKillGrineer",
      challengeName: "Assault the Grineer",
    });
    expect(normaliseBountyAlerts(list).map((a) => a.challengeName)).toEqual([
      "Repel the Corpus",
      "Assault the Grineer",
    ]);
    list = applyBountyAlertChange(list, {
      watch: false,
      syndicateKey: "ZarimanSyndicate",
      jobKey: "challenge:ZarimanKillCorpus",
    });
    expect(list.map((a) => a.challengeName)).toEqual(["Assault the Grineer"]);
  });

  it("adds once, removes by identity, and ignores malformed changes", () => {
    const one = applyBountyAlertChange([], change);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ syndicateKey: "HexSyndicate", jobKey: "challenge:X" });
    expect(applyBountyAlertChange(one, change)).toEqual(one);
    expect(
      applyBountyAlertChange(one, {
        watch: false,
        syndicateKey: "HexSyndicate",
        jobKey: "challenge:X",
      }),
    ).toEqual([]);
    for (const bad of [
      null,
      "x",
      { watch: "yes", syndicateKey: "a", jobKey: "b" },
      { watch: true },
    ]) {
      expect(applyBountyAlertChange(one, bad)).toEqual(one);
    }
  });
});

describe("normaliseBountyAlerts", () => {
  it("keeps well-formed rules once each", () => {
    const rules = normaliseBountyAlerts([
      { id: "a", syndicateKey: "HexSyndicate", jobKey: "challenge:X", missionType: "Survival" },
      { id: "b", syndicateKey: "The Hex", jobKey: "challenge:X" },
      { syndicateKey: "", jobKey: "challenge:Y" },
      null,
      { syndicateKey: "CetusSyndicate", jobKey: "job:/a", challengeDesc: 5 },
    ]);
    expect(rules.map((r) => r.jobKey)).toEqual(["challenge:X", "job:/a"]);
    expect(rules[1]).toMatchObject({ missionType: "Bounty" });
    expect(rules[1]?.id).toBeTruthy();
    expect(normaliseBountyAlerts("nope")).toEqual([]);
  });

  it("renames a saved Fornax node id to its mission and leaves other labels alone", () => {
    const rules = normaliseBountyAlerts([
      {
        id: "a",
        syndicateKey: "TauFornaxJunkyard",
        jobKey: "challenge:A",
        missionType: "TauNode103",
      },
      { id: "b", syndicateKey: "TauFornaxDocks", jobKey: "challenge:B", missionType: "Spy" },
      { id: "c", syndicateKey: "HexSyndicate", jobKey: "challenge:C", missionType: "TauNode999" },
      { id: "d", syndicateKey: "HexSyndicate", jobKey: "challenge:D", missionType: "constructor" },
    ]);
    expect(rules.map((r) => r.missionType)).toEqual([
      "Assassination",
      "Spy",
      "TauNode999",
      "constructor",
    ]);
    expect(rules[0]).toMatchObject({
      id: "a",
      syndicateKey: "TauFornaxJunkyard",
      jobKey: "challenge:A",
    });
  });
});

describe("bell toggling", () => {
  it("asks to watch an unwatched bounty and to stop watching a watched one", () => {
    const change = bountyAlertChangeFor([], hex, safeCracker);
    expect(change).toEqual({
      watch: true,
      syndicateKey: "HexSyndicate",
      jobKey: "challenge:VaniaSafeCracker",
      missionType: "Survival",
      challengeDesc: "Crack 3 safes",
    });
    const watched = applyBountyAlertChange([], change);
    expect(findBountyAlert(watched, hex, safeCracker)).toBe(watched[0]);
    expect(watchedBountyCount(watched, { ...hex, jobs: [safeCracker, { type: "Capture" }] })).toBe(
      1,
    );
    expect(bountyAlertChangeFor(watched, hex, safeCracker)).toEqual({
      watch: false,
      syndicateKey: "HexSyndicate",
      jobKey: "challenge:VaniaSafeCracker",
    });
  });

  it("keeps a free-roam job's path so the list can name it", () => {
    const job = {
      type: "Capture Bounty",
      jobType: "/Lotus/Types/Gameplay/Eidolon/Jobs/CaptureBountyCapOne",
    };
    expect(
      bountyAlertChangeFor([], { syndicate: "Ostrons", syndicateKey: "CetusSyndicate" }, job),
    ).toMatchObject({
      jobType: job.jobType,
    });
  });

  it("has nothing to send for a row with no identity", () => {
    expect(bountyAlertChangeFor([], hex, { type: "Capture" })).toBeNull();
  });

  it("names a tag by its board", () => {
    expect(syndicateDisplayName("HexSyndicate")).toBe("The Hex");
    expect(syndicateDisplayName("TauFornaxSyndicate")).toBe("TauFornaxSyndicate");
  });
});

describe("Fornax bounty alerts", () => {
  const NOW = Date.parse("2026-12-16T19:00:00.000Z");
  const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
  const killEximus = {
    type: "Spy",
    challenge: "/Lotus/Types/Challenges/Tau/TauKillEximusHardChallenge",
    challengeDesc: "Kill Eximus",
    enemyLevels: [75, 80],
  };
  const docks = { syndicate: "Manifold 90-BF", syndicateKey: "TauFornaxDocks" };
  const casino = { syndicate: "Lastbloom Lounge", syndicateKey: "TauFornaxCasino" };
  const junkyard = { syndicate: "Elder Rustgarden", syndicateKey: "TauFornaxJunkyard" };
  const fornaxBoard = (expiry: string, group = docks) => [{ ...group, expiry, jobs: [killEximus] }];

  it("names each hub board and marks only Junkyard predicted", () => {
    expect(syndicateDisplayName("TauFornaxDocks")).toBe("Manifold 90-BF");
    expect(canonicalSyndicateKey("Elder Rustgarden")).toBe("TauFornaxJunkyard");
    expect(isPredictedBountyBoard("TauFornaxJunkyard")).toBe(true);
    expect(isPredictedBountyBoard("Elder Rustgarden")).toBe(true);
    expect(isPredictedBountyBoard("TauFornaxCasino")).toBe(false);
    expect(isPredictedBountyBoard("Manifold 90-BF")).toBe(false);
    expect(isPredictedBountyBoard("HexSyndicate")).toBe(false);
    expect(bountyBoardLabelKey("TauFornaxJunkyard")).toBe("world.fornaxJunkyard");
    expect(bountyBoardLabelKey("HexSyndicate")).toBeNull();
  });

  it("still reads watches saved under the boards' former Fornax names", () => {
    expect(canonicalSyndicateKey("Fornax Docks")).toBe("TauFornaxDocks");
    expect(canonicalSyndicateKey("Fornax Junkyard")).toBe("TauFornaxJunkyard");
    expect(canonicalSyndicateKey("Fornax Casino")).toBe("TauFornaxCasino");
    expect(syndicateDisplayName("TauFornaxJunkyard")).toBe("Elder Rustgarden");
    expect(syndicateDisplayName("TauFornaxCasino")).toBe("Lastbloom Lounge");
    expect(isPredictedBountyBoard("Fornax Junkyard")).toBe(true);
    const saved: BountyAlert[] = [
      {
        id: "old",
        syndicateKey: "Fornax Docks",
        jobKey: "challenge:TauKillEximus",
        missionType: "Spy",
      },
    ];
    expect(findBountyAlert(saved, docks, killEximus)).toBeDefined();
    expect(findBountyAlert(saved, casino, killEximus)).toBeUndefined();
  });

  it("watches a challenge on one hub, not the same challenge on another", () => {
    const change = bountyAlertChangeFor([], docks, killEximus);
    expect(change).toMatchObject({
      watch: true,
      syndicateKey: "TauFornaxDocks",
      jobKey: "challenge:TauKillEximus",
      missionType: "Spy",
      challengeDesc: "Kill Eximus",
    });
    const alerts = applyBountyAlertChange([], change);
    expect(findBountyAlert(alerts, docks, killEximus)).toBeDefined();
    expect(findBountyAlert(alerts, casino, killEximus)).toBeUndefined();
  });

  it("rings when a later rotation brings it back, predicted only on Junkyard", () => {
    const alerts = applyBountyAlertChange([], bountyAlertChangeFor([], junkyard, killEximus));
    const memory = createBountyAlertMemory();
    expect(collectBountyAlertHits(fornaxBoard(at(30), junkyard), alerts, memory, NOW)).toEqual([]);
    expect(
      collectBountyAlertHits(fornaxBoard(at(180), casino), alerts, memory, NOW + 31 * 60_000),
    ).toEqual([]);
    const hits = collectBountyAlertHits(
      fornaxBoard(at(180), junkyard),
      alerts,
      memory,
      NOW + 31 * 60_000,
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ predicted: true });
    expect(formatBountyAlertBody(hits[0]!)).toBe(
      "Elder Rustgarden: Spy 75-80 - Kill Eximus (predicted)",
    );
  });

  it("does not call a Docks hit predicted", () => {
    const alerts = applyBountyAlertChange([], bountyAlertChangeFor([], docks, killEximus));
    const memory = createBountyAlertMemory();
    expect(collectBountyAlertHits(fornaxBoard(at(30)), alerts, memory, NOW)).toEqual([]);
    const hits = collectBountyAlertHits(fornaxBoard(at(180)), alerts, memory, NOW + 31 * 60_000);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.predicted).toBeUndefined();
    expect(formatBountyAlertBody(hits[0]!)).toBe("Manifold 90-BF: Spy 75-80 - Kill Eximus");
  });
});

// Discord request, 2026-12-19: show the Steel Path levels and the standing on
// each bounty row, not only the normal levels.
describe("steelPathLevels", () => {
  it("adds 100 levels on boards with a Steel Path version, by tag or display name", () => {
    expect(steelPathLevels("TauFornaxCasino", [70, 75])).toEqual([170, 175]);
    expect(steelPathLevels("ZarimanSyndicate", [50, 55])).toEqual([150, 155]);
    expect(steelPathLevels("The Holdfasts", [110, 115])).toEqual([210, 215]);
    expect(steelPathLevels("CetusSyndicate", [5, 15])).toEqual([105, 115]);
  });

  it("gives nothing for other boards or a job with no levels", () => {
    expect(steelPathLevels("SomeEventSyndicate", [30, 40])).toBeNull();
    expect(steelPathLevels("HexSyndicate", [0, 0])).toBeNull();
  });

  it("rejects string endpoints instead of concatenating them", () => {
    const levels = ["5", "15"] as unknown as [number, number];
    expect(steelPathLevels("CetusSyndicate", levels)).toBeNull();
    expect(steelPathLevels("CetusSyndicate", [5, "15"] as unknown as [number, number])).toBeNull();
  });
});

describe("bountyStanding", () => {
  it("adds up every stage", () => {
    expect(bountyStanding({ standingStages: [100, 100, 150] })).toBe(350);
    expect(bountyStanding({ standingStages: [4000] })).toBe(4000);
  });

  it("is 0 when the job carries no standing", () => {
    expect(bountyStanding({ standingStages: [] })).toBe(0);
    expect(bountyStanding({})).toBe(0);
    expect(bountyStanding({ standingStages: [Number.NaN, -5] })).toBe(0);
  });

  it("is 0 when a feed sends a scalar or an object instead of a list", () => {
    expect(bountyStanding({ standingStages: 4000 })).toBe(0);
    expect(bountyStanding({ standingStages: "4000" })).toBe(0);
    expect(bountyStanding({ standingStages: { 0: 4000, length: 1 } })).toBe(0);
    expect(bountyStanding({ standingStages: ["100", 200] })).toBe(200);
  });
});

describe("isRetiredBountyWatch", () => {
  const watch = (syndicateKey: string, jobKey: string) => ({ syndicateKey, jobKey });

  it("retires Fornax watches on the challenges 45.0.5 removed", () => {
    expect(isRetiredBountyWatch(watch("TauFornaxDocks", "challenge:TauKillEximus"))).toBe(true);
    expect(
      isRetiredBountyWatch(watch("TauFornaxJunkyard", "challenge:TauKillBlackRainEnemies")),
    ).toBe(true);
    expect(isRetiredBountyWatch(watch("Lastbloom Lounge", "challenge:TauKillEximus"))).toBe(true);
  });

  it("keeps Fornax watches on challenges a manifest still rolls", () => {
    expect(
      isRetiredBountyWatch(watch("TauFornaxCasino", "challenge:TauCasinoUseSlotMachine")),
    ).toBe(false);
    expect(isRetiredBountyWatch(watch("TauFornaxJunkyard", "challenge:TauCascadeBelowHalf"))).toBe(
      false,
    );
    expect(isRetiredBountyWatch(watch("TauFornaxDocks", "challenge:TauFastComplete"))).toBe(false);
  });

  it("only judges a challenge on the hub whose manifest is its own", () => {
    // Cascade runs on the Junkyard and Casino boards, not at the Docks.
    expect(isRetiredBountyWatch(watch("TauFornaxDocks", "challenge:TauCascadeBelowHalf"))).toBe(
      true,
    );
  });

  it("never retires other boards or free-roam job watches", () => {
    expect(isRetiredBountyWatch(watch("HexSyndicate", "challenge:VaniaSafeCracker"))).toBe(false);
    expect(isRetiredBountyWatch(watch("ZarimanSyndicate", "challenge:TauKillEximus"))).toBe(false);
    expect(isRetiredBountyWatch(watch("TauFornaxDocks", "job:/Lotus/Types/Jobs/Gone"))).toBe(false);
  });
});
