import {
  bountyAlertMatches,
  bountyJobKey,
  canonicalSyndicateKey,
  fornaxHubOf,
  type BountyAlert,
  type BountyAlertChange,
  type BountyJobLike,
  type FornaxHub,
} from "../../../config/shared/bountyAlerts.js";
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
