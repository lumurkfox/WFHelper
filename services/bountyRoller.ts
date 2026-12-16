// Seed bounties as the game rolls them on the client. World state ships only a
// seed for these boards; the jobs come from a job manifest in the game files.
// Port of GenerateChallengeMissions as browse.wf's oracle runs it
// (calamity-inc/wf.browse.oracle, bounty-cycle.pluto). For the same seed and
// manifest it gives the oracle's Zariman, Cavia and Hex boards exactly.

interface ChallengeEntry {
  /** "" for every node, else the one node the challenges belong to. */
  node: string;
  /** Only the Zariman manifest sets it: the entry applies to one faction. */
  faction?: string;
  challenges: readonly string[];
}

export interface JobManifest {
  nodes: readonly string[];
  tiers: ReadonlyArray<{ challenges: readonly ChallengeEntry[] }>;
}

interface RolledBounty {
  node: string;
  challenge: string;
  ally?: string;
}

const MASK_64 = (1n << 64n) - 1n;
const RNG_MUL = 0x5851f42d4c957f2dn;
const RNG_INC = 0x14057b7ef767814fn;

/** The game's SRandomInt: a 64-bit LCG whose high word picks in [min, max]. */
class SeededRandom {
  private state: bigint;

  constructor(seed: number) {
    this.state = BigInt.asUintN(64, BigInt(seed));
  }

  int(min: number, max: number): number {
    const span = max - min;
    if (span === 0) return min;
    this.state = (RNG_MUL * this.state + RNG_INC) & MASK_64;
    return min + Number(((this.state >> 32n) & 0x3fffffffn) % BigInt(span + 1));
  }

  /** SeededShuffleTable, in place. */
  shuffle<T>(list: T[]): T[] {
    for (let size = list.length; size >= 2; size--) {
      const pick = this.int(1, size) - 1;
      const swap = list[pick];
      list[pick] = list[size - 1];
      list[size - 1] = swap;
    }
    return list;
  }
}

/** The game's normalisation: the name up to its first difficulty marker. Kept
 *  apart from bountyJobKey's, which also strips "Normal", so the roll matches. */
function rollName(challengePath: string): string {
  const tail = challengePath.split("/").pop() ?? "";
  for (const marker of ["Easy", "VeryHard", "Hard", "Challenge"]) {
    const at = tail.indexOf(marker);
    if (at >= 0) return tail.slice(0, at);
  }
  return tail;
}

/** Höllvania only: an ally never runs the node named after them. */
const HEX_EXCLUDED_ALLY: Readonly<Record<string, string>> = {
  SolNode856: "ArthurAllyAgent",
  SolNode852: "LettieAllyAgent",
  SolNode851: "AmirAllyAgent",
  SolNode850: "EleanorAllyAgent",
  SolNode853: "AoiAllyAgent",
  SolNode854: "QuincyAllyAgent",
};
const HEX_LICH_NODES = ["SolNode852", "SolNode850", "SolNode854"];
const HEX_DROPPABLE_NODES = ["SolNode851", "SolNode852", "SolNode853", "SolNode854"];

function placeAllies(rng: SeededRandom, nodes: string[], allies: string[]): void {
  if (allies.length > 0 && allies.length < nodes.length) {
    const droppable = rng.shuffle([...HEX_DROPPABLE_NODES]);
    while (allies.length < nodes.length && droppable.length > 0) {
      const at = nodes.indexOf(droppable[0]);
      if (at >= 0) nodes.splice(at, 1);
      droppable.shift();
    }
  }
  rng.shuffle(allies);
  for (let i = 0; i < Math.min(allies.length, nodes.length); i++) {
    const excluded = HEX_EXCLUDED_ALLY[nodes[i]];
    if (excluded && allies[i].endsWith(`/${excluded}`)) {
      const other = (i + 1) % allies.length;
      [allies[i], allies[other]] = [allies[other], allies[i]];
    }
  }
}

/**
 * One board's bounties for a seed, one per manifest tier. `faction` is the
 * Zariman faction of the rotation; `allies` are Höllvania's protoframes.
 */
export function rollChallengeBounties(
  manifest: JobManifest,
  seed: number,
  options: { faction?: string; allies?: readonly string[] } = {},
): RolledBounty[] {
  const rng = new SeededRandom(seed);
  const nodes = rng.shuffle([...manifest.nodes]);
  const allies = options.allies ? [...options.allies] : null;
  const extraNodes = allies ? HEX_LICH_NODES : [...nodes];
  if (allies) placeAllies(rng, nodes, allies);

  const seen = new Set<string>();
  const out: RolledBounty[] = [];
  manifest.tiers.forEach((tier, index) => {
    const node =
      index < nodes.length ? nodes[index] : extraNodes[rng.int(1, extraNodes.length) - 1];
    const fresh: string[] = [];
    const repeats: string[] = [];
    for (const entry of tier.challenges) {
      if (entry.node !== "" && entry.node !== node) continue;
      if (entry.faction !== undefined && entry.faction !== options.faction) continue;
      for (const challenge of entry.challenges) {
        (seen.has(rollName(challenge)) ? repeats : fresh).push(challenge);
      }
    }
    const pool = fresh.length > 0 ? fresh : repeats;
    // No shipped manifest leaves a tier empty; if one ever does, skip it rather than invent a job.
    if (pool.length === 0) return;
    const challenge = pool[rng.int(1, pool.length) - 1];
    seen.add(rollName(challenge));
    const ally = allies && index < nodes.length ? allies[index] : undefined;
    out.push(ally ? { node, challenge, ally } : { node, challenge });
  });
  return out;
}
