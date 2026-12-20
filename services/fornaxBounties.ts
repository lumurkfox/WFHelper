// Fornax Alliance bounties. World state lists TauFornaxSyndicate with a seed and
// no jobs, and the oracle does not roll it, so the app rolls the three hub boards
// itself from the game's job manifests. Docks and Casino have matched the game;
// Junkyard has not, so its board is marked predicted and the UI says so.

import manifests from "../src/data/tauFornaxJobManifests.json";
import { rollChallengeBounties, type JobManifest } from "./bountyRoller";
import {
  FORNAX_BOUNTY_BOARDS,
  fornaxNodeMission,
  type FornaxHub,
} from "../config/shared/bountyAlerts";

/** The 4 levelled jobs per hub, trimmed from DE's manifests
 *  /Lotus/Types/TauFornax/Jobs/Tau{Docks,Junkyard,Casino}JobManifest as
 *  mirrored in calamity-inc/warframe-packages-bin-data (commit 8f06bebf03,
 *  Update 45.0.5.1, which dropped the Black Rain and Eximus challenges). Each
 *  tier keeps DE's enemyLevelModifier as `levelOffset` and xpAmount as
 *  `standing`. Each manifest has 2 more one-time Initiation quest jobs after
 *  these; they are left out. They roll after the 4 levelled jobs, so leaving
 *  them out does not change what those 4 roll. */
const HUB_MANIFESTS = manifests as Record<
  FornaxHub,
  JobManifest & {
    manifest: string;
    tiers: ReadonlyArray<JobManifest["tiers"][number] & { levelOffset: number; standing: number }>;
  }
>;

/** Every Fornax hub node is level 70-75 in DE's ExportRegions; a job adds its
 *  tier's offset, so the board runs 70-75, 80-85, 90-95, 100-105 as in game. */
const FORNAX_NODE_LEVELS: readonly [number, number] = [70, 75];

/** Challenges whose in-game text testers have read off the board, without the
 *  counts, which change with the tier. DE's exports carry no Tau challenge text
 *  yet, so the rest fall back to fornaxChallengeLabel. */
const FORNAX_CHALLENGE_TEXT: Readonly<Record<string, string>> = {
  TauCasinoUseSlotMachine: "Spin Three-Eyed Jesters",
  TauKillWithSlotMachineWeapon: "Kill Drowners with Jackpot weapons",
  TauFastComplete: "Complete the mission in time",
  TauAssassinationFastComplete: "Complete the mission in time",
  TauSurvivalAboveHalf: "Maintain life support",
  TauDestroyDecoration: "Destroy decorations",
};

/** The board title for a node: the region name when DE has one (it may be
 *  localised), else the node's mission, else the id. */
function fornaxNodeTitle(nodeId: string, text: FornaxBountyText): string {
  const named = text.nodeName(nodeId);
  if (named && named !== nodeId) return named;
  return fornaxNodeMission(nodeId) ?? nodeId;
}

const DIFFICULTY_TAIL = /(VeryHard|Hard|Easy|Normal)?(Challenge)?$/;

/** DE ships no text for the Tau bounty challenges yet, so the path becomes a
 *  readable label: the board's wording where a tester has read it, else the
 *  path as words (TauKillEximusHardChallenge -> "Kill Eximus"). */
export function fornaxChallengeLabel(challengePath: string): string {
  const slug = challengePath.split("/").pop() ?? "";
  const base = slug.replace(DIFFICULTY_TAIL, "");
  const known = Object.prototype.hasOwnProperty.call(FORNAX_CHALLENGE_TEXT, base)
    ? FORNAX_CHALLENGE_TEXT[base]
    : undefined;
  if (known) return known;
  const words = base
    .replace(/^Tau/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
  return words || slug || challengePath;
}

interface FornaxSyndicateMission {
  Tag?: unknown;
  Seed?: unknown;
  Activation?: unknown;
  Expiry?: unknown;
}

interface FornaxBountyText {
  /** The node's name ("Spy"), or its id when no region table names it. */
  nodeName(nodeId: string): string;
  /** DE's challenge text, if the game data has it. */
  challengeText?(challengePath: string): { desc?: string; name?: string } | null;
}

function dateMs(value: unknown): number {
  const raw = (value as { $date?: { $numberLong?: unknown } } | null)?.$date?.$numberLong;
  const ms = Number(raw);
  return Number.isFinite(ms) ? ms : 0;
}

/** The current Fornax rotation, or the latest one still running. */
function currentFornaxMission(
  missions: readonly FornaxSyndicateMission[],
  nowMs: number,
): FornaxSyndicateMission | null {
  const live = missions.filter(
    (m) =>
      m?.Tag === "TauFornaxSyndicate" && Number.isSafeInteger(m.Seed) && dateMs(m.Expiry) > nowMs,
  );
  return live.find((m) => dateMs(m.Activation) <= nowMs) ?? live[0] ?? null;
}

/** One rolled board per Fornax hub, for the rotation running at `nowMs`. */
export function parseFornaxBounties(
  missions: readonly FornaxSyndicateMission[] | undefined,
  nowMs: number,
  text: FornaxBountyText,
): unknown[] {
  const mission = currentFornaxMission(missions ?? [], nowMs);
  if (!mission) return [];
  const seed = mission.Seed as number;
  const expiry = new Date(dateMs(mission.Expiry)).toISOString();

  return FORNAX_BOUNTY_BOARDS.map((board) => {
    const manifest = HUB_MANIFESTS[board.hub];
    const jobs = rollChallengeBounties(manifest, seed).map((rolled, index) => {
      const info = text.challengeText?.(rolled.challenge) ?? null;
      const tier = manifest.tiers[index];
      const offset = tier?.levelOffset ?? 0;
      return {
        type: fornaxNodeTitle(rolled.node, text),
        node: rolled.node,
        enemyLevels: [FORNAX_NODE_LEVELS[0] + offset, FORNAX_NODE_LEVELS[1] + offset],
        tierIndex: index,
        // One stage, like the other seed boards: the tier's standing.
        standingStages: tier?.standing ? [tier.standing] : [],
        minMR: 0,
        challenge: rolled.challenge,
        challengeDesc: info?.desc || fornaxChallengeLabel(rolled.challenge),
        ...(info?.name ? { challengeName: info.name } : {}),
      };
    });
    return {
      syndicate: board.name,
      syndicateKey: board.syndicateKey,
      expiry,
      ...(board.verified ? {} : { predicted: true }),
      jobs,
    };
  });
}
