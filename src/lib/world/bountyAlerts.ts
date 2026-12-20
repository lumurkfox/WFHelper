import {
  bountyAlertMatches,
  bountyJobKey,
  canonicalSyndicateKey,
  fornaxHubOf,
  normaliseChallengeName,
  type BountyAlert,
  type BountyAlertChange,
  type BountyJobLike,
  type FornaxHub,
} from "../../../config/shared/bountyAlerts.js";
import fornaxManifests from "../../data/tauFornaxJobManifests.json";
import type { MessageKey, Translator } from "../i18n.js";
import { worldLabel } from "./worldLabels.js";

const FORNAX_BOARD_LABELS: Readonly<Record<FornaxHub, MessageKey>> = {
  docks: "world.fornaxDocks",
  junkyard: "world.fornaxJunkyard",
  casino: "world.fornaxCasino",
};

/** The app's own name for a board DE has no text for yet (the Fornax hubs). */
export function bountyBoardLabelKey(syndicateKey: string): MessageKey | null {
  const hub = fornaxHubOf(syndicateKey);
  return hub ? FORNAX_BOARD_LABELS[hub] : null;
}

/** A board's name as shown: the app's own for the Fornax hubs, else the
 *  game-language label of its English name. */
export function bountyBoardName(
  syndicateKey: string,
  english: string,
  t: Translator,
  labels: Readonly<Record<string, string>> | undefined,
): string {
  const key = bountyBoardLabelKey(syndicateKey);
  return key ? t(key) : worldLabel(labels, english);
}

interface BountyGroupRef {
  syndicate: string;
  syndicateKey: string;
}

/** The saved rule a bounty row's bell stands for, if one watches it. */
export function findBountyAlert(
  alerts: readonly BountyAlert[],
  group: BountyGroupRef,
  job: BountyJobLike,
): BountyAlert | undefined {
  const jobKey = bountyJobKey(job);
  const syndicateKey = group.syndicateKey || group.syndicate;
  return alerts.find((alert) => bountyAlertMatches(alert, syndicateKey, jobKey));
}

/** The change one bell press asks main to apply: watch the bounty, or stop
 *  watching it. Null for a row with nothing to identify it by. */
export function bountyAlertChangeFor(
  alerts: readonly BountyAlert[],
  group: BountyGroupRef,
  job: BountyJobLike,
): BountyAlertChange | null {
  const jobKey = bountyJobKey(job);
  if (!jobKey) return null;
  const syndicateKey = canonicalSyndicateKey(group.syndicateKey || group.syndicate);
  if (findBountyAlert(alerts, group, job)) return { watch: false, syndicateKey, jobKey };
  const challengeDesc = typeof job.challengeDesc === "string" ? job.challengeDesc : "";
  const challengeName = typeof job.challengeName === "string" ? job.challengeName : "";
  const jobType = typeof job.jobType === "string" ? job.jobType : "";
  return {
    watch: true,
    syndicateKey,
    jobKey,
    missionType: typeof job.type === "string" && job.type ? job.type : "Bounty",
    ...(challengeDesc ? { challengeDesc } : {}),
    ...(challengeName ? { challengeName } : {}),
    ...(jobType ? { jobType } : {}),
  };
}

/** How many of a board's current bounties a rule watches, for its header. */
export function watchedBountyCount(
  alerts: readonly BountyAlert[],
  group: BountyGroupRef & { jobs: readonly BountyJobLike[] },
): number {
  if (alerts.length === 0) return 0;
  return group.jobs.filter((job) => findBountyAlert(alerts, group, job)).length;
}

/** Boards whose bounties all have a Steel Path version. */
const STEEL_PATH_BOARDS: ReadonlySet<string> = new Set([
  "CetusSyndicate",
  "SolarisSyndicate",
  "EntratiSyndicate",
  "ZarimanSyndicate",
  "EntratiLabSyndicate",
  "HexSyndicate",
  "TauFornaxDocks",
  "TauFornaxJunkyard",
  "TauFornaxCasino",
]);

/** The Steel Path raises enemy levels by 100, bounties included. */
const STEEL_PATH_LEVEL_BONUS = 100;

/** A bounty's enemy levels on the Steel Path, or null for a board that has no
 *  Steel Path version or a job with no levels. */
export function steelPathLevels(
  syndicateKey: string,
  levels: readonly [number, number],
): [number, number] | null {
  if (!STEEL_PATH_BOARDS.has(canonicalSyndicateKey(syndicateKey))) return null;
  const real = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  if (!real(levels[0]) || !real(levels[1])) return null;
  return [levels[0] + STEEL_PATH_LEVEL_BONUS, levels[1] + STEEL_PATH_LEVEL_BONUS];
}

/** Standing for finishing every stage of a bounty, before any bonus. A feed
 *  can send a scalar or an object here; only a real array counts. */
export function bountyStanding(job: { standingStages?: unknown }): number {
  const stages = job.standingStages;
  if (!Array.isArray(stages)) return 0;
  return stages.reduce<number>(
    (sum, stage) =>
      sum + (typeof stage === "number" && Number.isFinite(stage) && stage > 0 ? stage : 0),
    0,
  );
}

type FornaxManifests = Record<
  FornaxHub,
  { tiers: ReadonlyArray<{ challenges: ReadonlyArray<{ challenges: readonly string[] }> }> }
>;

const liveFornaxChallenges = new Map<FornaxHub, ReadonlySet<string>>();

/** Every challenge, difficulty stripped, a hub's current manifest can roll. */
function fornaxChallengesOf(hub: FornaxHub): ReadonlySet<string> {
  let names = liveFornaxChallenges.get(hub);
  if (!names) {
    names = new Set(
      (fornaxManifests as FornaxManifests)[hub].tiers.flatMap((tier) =>
        tier.challenges.flatMap((entry) => entry.challenges.map(normaliseChallengeName)),
      ),
    );
    liveFornaxChallenges.set(hub, names);
  }
  return names;
}

/** A watch on a Fornax challenge no current manifest holds (Update 45.0.5 took
 *  Eximus and Black Rain out): it can never fire. Other boards and free-roam
 *  job watches are never retired. */
export function isRetiredBountyWatch(alert: Pick<BountyAlert, "syndicateKey" | "jobKey">): boolean {
  const hub = fornaxHubOf(alert.syndicateKey);
  if (!hub || !alert.jobKey.startsWith("challenge:")) return false;
  return !fornaxChallengesOf(hub).has(alert.jobKey.slice("challenge:".length));
}
