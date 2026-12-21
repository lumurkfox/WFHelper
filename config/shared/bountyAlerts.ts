/** A watched bounty: the bell on a bounty row saves one, and main rings when a
 *  rotation brings a bounty with the same identity back. */
export interface BountyAlert {
  id: string;
  /** World-state tag, e.g. HexSyndicate, whatever name the row arrived under. */
  syndicateKey: string;
  /** What makes two bounties "the same one" across rotations; see bountyJobKey. */
  jobKey: string;
  /** English mission and challenge text at the time it was saved, for the list. */
  missionType: string;
  challengeDesc?: string;
  /** The challenge's name, since two challenges can share a description. */
  challengeName?: string;
  /** Free-roam bounties: the job path, so the list names it as the board does. */
  jobType?: string;
  /** Free-roam bounties: the job's English title, resolved by main when saved,
   *  so the list can tell two jobs of one kind apart after they rotate out. */
  jobTitle?: string;
}

/** One bell press, applied by main to the saved list, so a window holding an
 *  older copy of the list cannot drop watches made elsewhere. */
export interface BountyAlertChange {
  watch: boolean;
  syndicateKey: string;
  jobKey: string;
  missionType?: string;
  challengeDesc?: string;
  challengeName?: string;
  jobType?: string;
}

export interface BountyJobLike {
  type?: unknown;
  jobType?: unknown;
  challenge?: unknown;
  challengeDesc?: unknown;
  challengeName?: unknown;
  enemyLevels?: unknown;
}

export type FornaxHub = "docks" | "junkyard" | "casino";

/** Fornax runs three hub boards off one TauFornaxSyndicate seed; each gets its
 *  own key so a watch names the hub, after the manifest tags Docks, Junkyard, Casino.
 *  `verified` hubs matched the game's board for a whole rotation (2026-12-17,
 *  14:32 to 17:02 UTC: Manifold 90-BF and Lastbloom Lounge). Junkyard (Elder
 *  Rustgarden) rolled a different board that rotation, so it stays predicted. */
export const FORNAX_BOUNTY_BOARDS: ReadonlyArray<{
  hub: FornaxHub;
  syndicateKey: string;
  name: string;
  verified: boolean;
}> = [
  { hub: "docks", syndicateKey: "TauFornaxDocks", name: "Manifold 90-BF", verified: true },
  {
    hub: "junkyard",
    syndicateKey: "TauFornaxJunkyard",
    name: "Elder Rustgarden",
    verified: false,
  },
  { hub: "casino", syndicateKey: "TauFornaxCasino", name: "Lastbloom Lounge", verified: true },
];

/** The names the Fornax boards went by before they took their in-game hub
 *  names. Watches saved under them still resolve to the same board. */
const FORNAX_FORMER_NAMES: Readonly<Record<string, string>> = {
  "Fornax Docks": "TauFornaxDocks",
  "Fornax Junkyard": "TauFornaxJunkyard",
  "Fornax Casino": "TauFornaxCasino",
};

const SYNDICATE_TAGS: Record<string, string> = {
  Ostrons: "CetusSyndicate",
  "Solaris United": "SolarisSyndicate",
  Entrati: "EntratiSyndicate",
  "The Holdfasts": "ZarimanSyndicate",
  "The Hex": "HexSyndicate",
  Cavia: "EntratiLabSyndicate",
  ...Object.fromEntries(FORNAX_BOUNTY_BOARDS.map((board) => [board.name, board.syndicateKey])),
  // After the current names, so syndicateDisplayName never returns a former one.
  ...FORNAX_FORMER_NAMES,
};

/** The mission each Fornax hub node runs, as the in-game board titles its
 *  bounties. DE's region export names only the six fissure nodes, so the
 *  others would show their raw id. Hub and mission per the wiki's Fornax node
 *  list; the manifests' node-only challenges agree (TauNode103's only one is
 *  Assassination Fast Complete, TauNode113 has Mayhem High Value Destructibles).
 *  A Discord tester saw Mayhem, Spy, Survival, Racket on the Docks board and
 *  Assassination, Spy, Racket, Void Cascade on the Junkyard board. */
const FORNAX_NODE_MISSIONS: Readonly<Record<string, string>> = {
  // Manifold 90-BF (Docks)
  TauNode113: "Mayhem",
  TauNode120: "Racket",
  TauNode122: "Spy",
  TauNode125: "Survival",
  // Elder Rustgarden (Junkyard)
  TauNode103: "Assassination",
  TauNode105: "Void Cascade",
  TauNode121: "Racket",
  TauNode123: "Spy",
  // Lastbloom Lounge (Casino)
  TauNode102: "Assassination",
  TauNode104: "Void Cascade",
  TauNode112: "Mayhem",
  TauNode124: "Survival",
};

/** The mission a Fornax hub node runs, or undefined for any other id. */
export function fornaxNodeMission(nodeId: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(FORNAX_NODE_MISSIONS, nodeId)
    ? FORNAX_NODE_MISSIONS[nodeId]
    : undefined;
}

/** Boards the app rolls itself that have not matched the game yet. */
export function isPredictedBountyBoard(syndicateKey: string): boolean {
  const tag = canonicalSyndicateKey(syndicateKey);
  return FORNAX_BOUNTY_BOARDS.some((board) => board.syndicateKey === tag && !board.verified);
}

/** The Fornax hub a board key names, if it is one. */
export function fornaxHubOf(syndicateKey: string): FornaxHub | null {
  const tag = canonicalSyndicateKey(syndicateKey);
  return FORNAX_BOUNTY_BOARDS.find((board) => board.syndicateKey === tag)?.hub ?? null;
}

/** World-state groups name a syndicate by tag or by display name, and both spell
 *  the same bounty board; callers key their own tables off the tag this returns. */
export function canonicalSyndicateKey(syndicate: string): string {
  return SYNDICATE_TAGS[syndicate] ?? syndicate;
}

/** The board's English display name for a tag; the renderer's label map localises it. */
export function syndicateDisplayName(syndicateKey: string): string {
  for (const [name, tag] of Object.entries(SYNDICATE_TAGS)) {
    if (tag === syndicateKey) return name;
  }
  return syndicateKey;
}

/** The game's own normalisation (GenerateChallengeMissions): a challenge minus its
 *  difficulty, so the Easy and Hard safe-cracker bounties count as one. */
export function normaliseChallengeName(challengePath: string): string {
  const tail = challengePath.split("/").pop() ?? "";
  for (const marker of ["Easy", "VeryHard", "Hard", "Normal", "Challenge"]) {
    const at = tail.indexOf(marker);
    if (at > 0) return tail.slice(0, at);
  }
  return tail;
}

/** A seed bounty is its challenge, wherever and at whatever tier it rolls; a
 *  free-roam bounty is its job. Null when the row carries neither. */
export function bountyJobKey(job: BountyJobLike): string | null {
  if (typeof job.challenge === "string" && job.challenge) {
    const name = normaliseChallengeName(job.challenge);
    if (name) return `challenge:${name}`;
  }
  if (typeof job.jobType === "string" && job.jobType) return `job:${job.jobType}`;
  return null;
}

export function bountyAlertMatches(
  alert: Pick<BountyAlert, "syndicateKey" | "jobKey">,
  syndicateKey: string,
  jobKey: string | null,
): boolean {
  return (
    jobKey !== null &&
    alert.jobKey === jobKey &&
    canonicalSyndicateKey(alert.syndicateKey) === canonicalSyndicateKey(syndicateKey)
  );
}

interface BountyAlertHit {
  syndicate: string;
  missionType: string;
  challengeDesc?: string;
  jobType?: string;
  enemyLevels: [number, number];
  /** Rolled by the app, not confirmed in game. */
  predicted?: boolean;
}

interface BountyGroupLike {
  syndicate?: unknown;
  syndicateKey?: unknown;
  expiry?: unknown;
  jobs?: unknown;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function levels(value: unknown): [number, number] {
  if (!Array.isArray(value)) return [0, 0];
  return [Number(value[0]) || 0, Number(value[1]) || 0];
}

/** What main remembers between polls: which boards it has seen at least once,
 *  and every bounty already shown, until its rotation ends. */
interface BountyAlertMemory {
  primed: Set<string>;
  seen: Map<string, number>;
}

export function createBountyAlertMemory(): BountyAlertMemory {
  return { primed: new Set(), seen: new Map() };
}

/**
 * Bounties a rule watches that this poll shows for the first time.
 *
 * A board's first valid appearance only primes it: starting the app, or a
 * board's source coming back after an outage, never rings for what is already
 * up. A board without a future expiry, or without a job that can be
 * identified, is skipped, since nothing on it can be told apart later. Each bounty rings once per rotation, however
 * often its board drops out and comes back.
 */
export function collectBountyAlertHits(
  bounties: unknown,
  alerts: readonly BountyAlert[],
  memory: BountyAlertMemory,
  nowMs: number,
): BountyAlertHit[] {
  for (const [key, expiresAt] of memory.seen) {
    if (expiresAt <= nowMs) memory.seen.delete(key);
  }
  const hits: BountyAlertHit[] = [];
  if (!Array.isArray(bounties)) return hits;
  for (const raw of bounties) {
    if (!raw || typeof raw !== "object") continue;
    const group = raw as BountyGroupLike;
    const syndicateKey = canonicalSyndicateKey(text(group.syndicateKey) || text(group.syndicate));
    if (!syndicateKey || !Array.isArray(group.jobs)) continue;
    const expiresAt = Date.parse(text(group.expiry));
    if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) continue;
    const jobs = group.jobs
      .filter((job): job is BountyJobLike => !!job && typeof job === "object")
      .map((job) => ({ job, jobKey: bountyJobKey(job) }))
      .filter((entry): entry is { job: BountyJobLike; jobKey: string } => entry.jobKey !== null);
    // A fallback source can send a board with no identifiable jobs; it must not
    // count as the board's first sighting, or the real board would then ring.
    if (jobs.length === 0) continue;
    const priming = !memory.primed.has(syndicateKey);
    memory.primed.add(syndicateKey);
    for (const { job, jobKey } of jobs) {
      const seenKey = `${syndicateKey}|${expiresAt}|${jobKey}`;
      if (memory.seen.has(seenKey)) continue;
      memory.seen.set(seenKey, expiresAt);
      if (priming) continue;
      if (!alerts.some((alert) => bountyAlertMatches(alert, syndicateKey, jobKey))) continue;
      const challengeDesc = text(job.challengeDesc);
      const jobType = text(job.jobType);
      hits.push({
        syndicate: text(group.syndicate) || syndicateKey,
        missionType: text(job.type) || "Bounty",
        ...(challengeDesc ? { challengeDesc } : {}),
        ...(jobType ? { jobType } : {}),
        enemyLevels: levels(job.enemyLevels),
        ...(isPredictedBountyBoard(syndicateKey) ? { predicted: true } : {}),
      });
    }
  }
  return hits;
}

/** `jobTitle` names a free-roam job by its path, as the board does; without one
 *  the body falls back to the short mission label. */
export function formatBountyAlertBody(
  hit: BountyAlertHit,
  jobTitle: (jobType: string) => string | null = () => null,
): string {
  const [lo, hi] = hit.enemyLevels;
  const range = lo || hi ? ` ${lo}-${hi}` : "";
  const desc = hit.challengeDesc ? ` - ${hit.challengeDesc}` : "";
  const mission = (hit.jobType && jobTitle(hit.jobType)) || hit.missionType;
  const predicted = hit.predicted ? " (predicted)" : "";
  return `${hit.syndicate}: ${mission}${range}${desc}${predicted}`;
}

/** The saved list after one bell press; pressing twice for the same state is a no-op. */
export function applyBountyAlertChange(
  alerts: readonly BountyAlert[],
  change: unknown,
  jobTitle: (jobType: string) => string | null = () => null,
): BountyAlert[] {
  if (!change || typeof change !== "object") return [...alerts];
  const c = change as Record<string, unknown>;
  const syndicateKey = text(c.syndicateKey);
  const jobKey = text(c.jobKey);
  if (!syndicateKey || !jobKey || typeof c.watch !== "boolean") return [...alerts];
  if (!c.watch) return alerts.filter((alert) => !bountyAlertMatches(alert, syndicateKey, jobKey));
  if (alerts.some((alert) => bountyAlertMatches(alert, syndicateKey, jobKey))) return [...alerts];
  const challengeDesc = text(c.challengeDesc);
  const challengeName = text(c.challengeName);
  const jobType = text(c.jobType);
  const title = jobType ? jobTitle(jobType) : null;
  return [
    ...alerts,
    {
      id: Math.random().toString(36).slice(2, 10),
      syndicateKey: canonicalSyndicateKey(syndicateKey),
      jobKey,
      missionType: text(c.missionType) || "Bounty",
      ...(challengeDesc ? { challengeDesc } : {}),
      ...(challengeName ? { challengeName } : {}),
      ...(jobType ? { jobType } : {}),
      ...(title ? { jobTitle: title } : {}),
    },
  ];
}

/** Watches saved before Fornax nodes had mission names kept the raw node id
 *  (TauNode103) as their label; an exact match becomes the mission name. */
function savedMissionType(saved: string): string {
  return fornaxNodeMission(saved) ?? (saved || "Bounty");
}

/** Saved rules are user data from disk: keep the well-formed ones, one per bounty. */
export function normaliseBountyAlerts(value: unknown): BountyAlert[] {
  if (!Array.isArray(value)) return [];
  const out: BountyAlert[] = [];
  const keys = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const syndicateKey = text(r.syndicateKey);
    const jobKey = text(r.jobKey);
    if (!syndicateKey || !jobKey) continue;
    const dedupe = `${canonicalSyndicateKey(syndicateKey)}|${jobKey}`;
    if (keys.has(dedupe)) continue;
    keys.add(dedupe);
    const challengeDesc = text(r.challengeDesc);
    const challengeName = text(r.challengeName);
    const jobType = text(r.jobType);
    const jobTitle = text(r.jobTitle);
    out.push({
      id: text(r.id) || Math.random().toString(36).slice(2, 10),
      syndicateKey,
      jobKey,
      missionType: savedMissionType(text(r.missionType)),
      ...(challengeDesc ? { challengeDesc } : {}),
      ...(challengeName ? { challengeName } : {}),
      ...(jobType ? { jobType } : {}),
      ...(jobTitle ? { jobTitle } : {}),
    });
  }
  return out;
}
