import { describe, expect, it } from "vitest";

import { rollChallengeBounties, type JobManifest } from "../../services/bountyRoller";
import { fornaxChallengeLabel, parseFornaxBounties } from "../../services/fornaxBounties";
import rotation from "../fixtures/world/bountyRotation-2026-12-16.json";
import manifests450 from "../fixtures/world/tauFornaxJobManifests-45.0.0.json";

// One real rotation, 2026-12-16 18:32 to 21:02 UTC: DE's world state (seed only)
// next to what browse.wf's oracle rolled for it.
const seed = rotation.syndicateMissions[0]!.Seed;
const ROTATION_START = 1797445952852;
const ROTATION_END = 1797454951726;
const DURING = ROTATION_START + 60_000;
const HEX_ALLIES = ["Amir", "Aoi", "Arthur", "Eleanor", "Lettie", "Quincy"].map(
  (name) => `/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/${name}AllyAgent`,
);
const manifests = rotation.manifests as Record<string, JobManifest>;

type FornaxBoard = {
  syndicate: string;
  syndicateKey: string;
  expiry: string;
  predicted?: boolean;
  jobs: Array<{
    type: string;
    node: string;
    challenge: string;
    challengeDesc: string;
    enemyLevels: [number, number];
    tierIndex: number;
    standingStages: number[];
  }>;
};

const idText = { nodeName: (nodeId: string) => nodeId };

describe("rollChallengeBounties", () => {
  it("rolls the oracle's Zariman board", () => {
    expect(
      rollChallengeBounties(manifests.ZarimanSyndicate!, seed, {
        faction: rotation.oracle.zarimanFaction,
      }),
    ).toEqual(rotation.oracle.bounties.ZarimanSyndicate);
  });

  it("rolls the oracle's Cavia board", () => {
    expect(rollChallengeBounties(manifests.EntratiLabSyndicate!, seed)).toEqual(
      rotation.oracle.bounties.EntratiLabSyndicate,
    );
  });

  it("rolls the oracle's Hex board, allies included", () => {
    expect(rollChallengeBounties(manifests.HexSyndicate!, seed, { allies: HEX_ALLIES })).toEqual(
      rotation.oracle.bounties.HexSyndicate,
    );
  });

  it("does not change the manifest it rolls from", () => {
    const before = JSON.stringify(manifests.HexSyndicate);
    rollChallengeBounties(manifests.HexSyndicate!, seed, { allies: HEX_ALLIES });
    expect(JSON.stringify(manifests.HexSyndicate)).toBe(before);
  });

  it("skips a tier with nothing to pick instead of inventing a job", () => {
    const manifest: JobManifest = {
      nodes: ["A"],
      tiers: [{ challenges: [{ node: "B", challenges: ["/X/OnlyOnBChallenge"] }] }],
    };
    expect(rollChallengeBounties(manifest, 1)).toEqual([]);
  });
});

describe("parseFornaxBounties", () => {
  const boards = parseFornaxBounties(rotation.syndicateMissions, DURING, idText) as FornaxBoard[];
  const board = (key: string) => boards.find((b) => b.syndicateKey === key)!;
  const rows = (key: string) =>
    board(key).jobs.map((job) => [job.node, job.challenge.split("/").pop()]);

  it("rolls one board per hub and marks only Junkyard predicted", () => {
    expect(boards.map((b) => [b.syndicateKey, b.syndicate, b.predicted])).toEqual([
      ["TauFornaxDocks", "Manifold 90-BF", undefined],
      ["TauFornaxJunkyard", "Elder Rustgarden", true],
      ["TauFornaxCasino", "Lastbloom Lounge", undefined],
    ]);
    for (const b of boards) expect(b.expiry).toBe(new Date(ROTATION_END).toISOString());
  });

  // Update 45.0.5 (2026-12-19) dropped the Black Rain and Eximus challenges
  // from every Fornax pool, so these differ from what 45.0.0 rolled for the seed.
  it("rolls the Docks board", () => {
    expect(rows("TauFornaxDocks")).toEqual([
      ["TauNode122", "TauFastCompleteEasyChallenge"],
      ["TauNode125", "TauKillWithSlotMachineWeaponChallenge"],
      ["TauNode113", "TauMayhemHighValueDestructiblesHardChallenge"],
      ["TauNode120", "TauRacketLoseChipsOnDamageChallenge"],
    ]);
  });

  it("rolls the Junkyard board", () => {
    expect(rows("TauFornaxJunkyard")).toEqual([
      ["TauNode123", "TauFastCompleteEasyChallenge"],
      ["TauNode103", "TauAssassinationFastCompleteChallenge"],
      ["TauNode121", "TauRacketLoseChipsOnDamageChallenge"],
      ["TauNode105", "TauCasinoUseSlotMachineVeryHardChallenge"],
    ]);
  });

  it("rolls the Casino board", () => {
    expect(rows("TauFornaxCasino")).toEqual([
      ["TauNode104", "TauKillWithSlotMachineWeaponEasyChallenge"],
      ["TauNode112", "TauCasinoUseSlotMachineChallenge"],
      ["TauNode102", "TauDestroyDecorationHardChallenge"],
      ["TauNode124", "TauSurvivalAboveHalfVeryHardChallenge"],
    ]);
  });

  // Screenshots of the game's boards, 2026-12-17 16:47 to 16:54 UTC (seed 56216),
  // taken under Update 45.0.0, so they are rolled from that version's manifests.
  it("rolls the Docks and Casino boards the game showed", () => {
    const old = manifests450 as Record<string, JobManifest>;
    const rolled = (hub: string) =>
      rollChallengeBounties(old[hub]!, 56216).map((job) => [
        job.node,
        job.challenge.split("/").pop(),
      ]);
    // Manifold 90-BF: Jackpot weapons, hive-drowned, decorations on the Racket node, 3 spins.
    expect(rolled("docks")).toEqual([
      ["TauNode125", "TauKillWithSlotMachineWeaponEasyChallenge"],
      ["TauNode122", "TauKillBlackRainEnemiesChallenge"],
      ["TauNode120", "TauDestroyDecorationHardChallenge"],
      ["TauNode113", "TauCasinoUseSlotMachineVeryHardChallenge"],
    ]);
    // Lastbloom Lounge: Jackpot weapons, 10 Eximus, life support on Survival, 3 spins.
    expect(rolled("casino")).toEqual([
      ["TauNode112", "TauKillWithSlotMachineWeaponEasyChallenge"],
      ["TauNode104", "TauKillEximusChallenge"],
      ["TauNode124", "TauSurvivalAboveHalfHardChallenge"],
      ["TauNode102", "TauCasinoUseSlotMachineVeryHardChallenge"],
    ]);
  });

  // Discord report, 2026-12-19 (after Update 45.0.5): the game's Lastbloom Lounge
  // board read Assassination "Spin 1 Three Eyed Jesters" 70-75 for 1,000 standing,
  // Mayhem "Complete the mission in 7 minutes" 80-85 for 2,000, Void Cascade "Kill 9
  // Drowners with Jackpot weapons" and Survival "Maintain life support" 100-105 for
  // 4,000; the app showed decorations on Assassination and levels 55-90. The
  // rotation's seed is not known; 5355 is one seed that rolls that board.
  it("rolls the board from the Discord report with the game's levels and standing", () => {
    const at = (ms: number) => ({ $date: { $numberLong: String(ms) } });
    const casino = (
      parseFornaxBounties(
        [{ Tag: "TauFornaxSyndicate", Seed: 5355, Activation: at(0), Expiry: at(ROTATION_END) }],
        DURING,
        idText,
      ) as FornaxBoard[]
    ).find((b) => b.syndicateKey === "TauFornaxCasino")!;
    expect(
      casino.jobs.map((job) => [job.type, job.challengeDesc, job.enemyLevels, job.standingStages]),
    ).toEqual([
      ["Assassination", "Spin Three-Eyed Jesters", [70, 75], [1000]],
      ["Mayhem", "Complete the mission in time", [80, 85], [2000]],
      ["Void Cascade", "Kill Drowners with Jackpot weapons", [90, 95], [3000]],
      ["Survival", "Maintain life support", [100, 105], [4000]],
    ]);
    // 45.0.0's pools rolled decorations on Assassination for the same seed.
    const old = manifests450 as Record<string, JobManifest>;
    expect(rollChallengeBounties(old.casino!, 5355)[0]!.challenge).toMatch(/DestroyDecoration/);
  });

  it("gives the four levelled jobs the node level plus the tier's offset, and its standing", () => {
    for (const b of boards) {
      expect(b.jobs.map((job) => [job.tierIndex, job.enemyLevels, job.standingStages])).toEqual([
        [0, [70, 75], [1000]],
        [1, [80, 85], [2000]],
        [2, [90, 95], [3000]],
        [3, [100, 105], [4000]],
      ]);
    }
  });

  it("names nodes through the caller, else by mission, and falls back to readable challenge text", () => {
    const named = parseFornaxBounties(rotation.syndicateMissions, DURING, {
      nodeName: (nodeId) => (nodeId === "TauNode124" ? "Überleben" : nodeId),
    }) as FornaxBoard[];
    const casino = named.find((b) => b.syndicateKey === "TauFornaxCasino")!;
    expect(casino.jobs.map((job) => [job.type, job.challengeDesc])).toEqual([
      ["Void Cascade", "Kill Drowners with Jackpot weapons"],
      ["Mayhem", "Spin Three-Eyed Jesters"],
      ["Assassination", "Destroy decorations"],
      ["Überleben", "Maintain life support"],
    ]);
  });

  // Discord report, 2026-12-18: the game's Manifold 90-BF board read Mayhem, Spy,
  // Survival, Racket; the app showed TauNode113 and TauNode125 because DE's
  // region export names only the six fissure nodes. Seed 81363 is the rotation
  // of the tester's Junkyard screenshot.
  it("titles every hub node by its mission when the region export has no name", () => {
    const at = (ms: number) => ({ $date: { $numberLong: String(ms) } });
    const boards = parseFornaxBounties(
      [
        {
          Tag: "TauFornaxSyndicate",
          Seed: 81363,
          Activation: at(Date.UTC(2026, 11, 18, 3, 2)),
          Expiry: at(Date.UTC(2026, 11, 18, 5, 32)),
        },
      ],
      Date.UTC(2026, 11, 18, 3, 10),
      idText,
    ) as FornaxBoard[];
    const titles = (key: string) =>
      boards.find((b) => b.syndicateKey === key)!.jobs.map((job) => job.type);
    expect(titles("TauFornaxDocks")).toEqual(["Mayhem", "Spy", "Racket", "Survival"]);
    expect(titles("TauFornaxJunkyard")).toEqual(["Racket", "Spy", "Void Cascade", "Assassination"]);
    for (const board of boards) {
      for (const job of board.jobs) expect(job.type).not.toMatch(/^TauNode/);
    }
  });

  it("prefers DE's challenge text when the game data has it", () => {
    const [docks] = parseFornaxBounties(rotation.syndicateMissions, DURING, {
      ...idText,
      challengeText: (path) =>
        path.endsWith("TauMayhemHighValueDestructiblesHardChallenge")
          ? { desc: "Destroy 10 Jackpots", name: "Jackpot Hunter" }
          : null,
    }) as Array<FornaxBoard & { jobs: Array<{ challengeName?: string }> }>;
    expect(docks!.jobs[2]).toMatchObject({
      challengeDesc: "Destroy 10 Jackpots",
      challengeName: "Jackpot Hunter",
    });
    expect(docks!.jobs[0]).not.toHaveProperty("challengeName");
  });

  it("rolls nothing once the rotation has ended or without a Fornax entry", () => {
    expect(parseFornaxBounties(rotation.syndicateMissions, ROTATION_END, idText)).toEqual([]);
    expect(parseFornaxBounties([rotation.syndicateMissions[0]!], DURING, idText)).toEqual([]);
    expect(parseFornaxBounties(undefined, DURING, idText)).toEqual([]);
  });

  it("ignores an entry with no usable seed", () => {
    const [, fornax] = rotation.syndicateMissions;
    expect(parseFornaxBounties([{ ...fornax!, Seed: "82882" }], DURING, idText)).toEqual([]);
  });
});

describe("fornaxChallengeLabel", () => {
  it("reads a challenge path as words, difficulty dropped", () => {
    expect(fornaxChallengeLabel("/Lotus/Types/Challenges/Tau/TauKillEximusHardChallenge")).toBe(
      "Kill Eximus",
    );
    expect(
      fornaxChallengeLabel("/Lotus/Types/Challenges/Tau/TauRacketLoseChipsOnDamageChallenge"),
    ).toBe("Racket Lose Chips On Damage");
  });

  it("uses the board's own wording where testers have read it", () => {
    expect(fornaxChallengeLabel("/Lotus/Types/Challenges/Tau/TauFastCompleteChallenge")).toBe(
      "Complete the mission in time",
    );
    expect(
      fornaxChallengeLabel("/Lotus/Types/Challenges/Tau/TauCasinoUseSlotMachineEasyChallenge"),
    ).toBe("Spin Three-Eyed Jesters");
    expect(
      fornaxChallengeLabel(
        "/Lotus/Types/Challenges/Tau/TauKillWithSlotMachineWeaponVeryHardChallenge",
      ),
    ).toBe("Kill Drowners with Jackpot weapons");
  });
});
