/** Mission-type naming shared by the world-state parser, the fissure-alert
 *  dropdown and the alert matcher, so a saved rule always names an emitted label. */

/** Fallback MT_ labels for the enums DE's ExportMissionTypes leaves unnamed, and
 *  for a failed export load. Values mirror DE's own dictionary so both paths
 *  agree. A divergence here is what made Interception read "Infested Salvage". */
export const MISSION_TYPE_LABELS: Readonly<Record<string, string>> = {
  MT_ALCHEMY: "Alchemy",
  MT_ARENA: "Arena",
  MT_ARMAGEDDON: "Void Armageddon",
  MT_ARTIFACT: "Disruption",
  MT_ASSASSINATION: "Assassination",
  MT_ASSAULT: "Assault",
  MT_CAPTURE: "Capture",
  MT_CONVOY_DEFENSE: "Convoy",
  MT_CORRUPTION: "Void Flood",
  // DE ships no name for this one; "Deception" is the in-game wording.
  MT_COUNTER_INTEL: "Deception",
  MT_DEFENSE: "Defense",
  MT_ENDLESS_CAPTURE: "Legacyte Harvest",
  MT_ENDLESS_EXTERMINATION: "Sanctuary Onslaught",
  MT_EVACUATION: "Defection",
  MT_EXCAVATE: "Excavation",
  MT_EXTERMINATION: "Exterminate",
  MT_HIVE: "Hive",
  MT_INTEL: "Spy",
  MT_JUNCTION: "Solar Rail Junction",
  MT_LANDSCAPE: "Free Roam",
  MT_MAYHEM: "Mayhem",
  MT_MOBILE_DEFENSE: "Mobile Defense",
  MT_PURIFY: "Infested Salvage",
  MT_PURSUIT: "Pursuit",
  MT_PVP: "Conclave",
  MT_RACE: "Rush",
  MT_RACKET: "Racket",
  // Void storms carry no MissionType; this only covers a node-less MT_RAILJACK.
  MT_RAILJACK: "Railjack",
  MT_RESCUE: "Rescue",
  MT_RETRIEVAL: "Hijack",
  MT_SABOTAGE: "Sabotage",
  MT_SURVIVAL: "Survival",
  MT_TERRITORY: "Interception",
  MT_VAULTS: "Netracell",
  MT_VOID_CASCADE: "Void Cascade",
};

/** Perita (Tau) nodes run new missions under older MT_ enums: Coral's Harvest
 *  arrives as MT_DEFENSE and Silica's Engineer Defense as MT_MOBILE_DEFENSE, so
 *  the enum alone would mislabel them. Names follow the in-game node list.
 *  Fornax names its Mayhem and Racket nodes after the mission they run. */
const NODE_MISSION_LABELS: Readonly<Record<string, string>> = {
  TauNode112: "Mayhem",
  TauNode120: "Racket",
  TauNode154: "Engineer Defense",
  TauNode155: "Harvest",
  TauNode156: "Convoy",
};

/** Missions each planet can offer a fissure on, where that is a short, fixed
 *  list. Fornax's and Perita's six nodes run one mission each. */
const PLANET_FISSURE_MISSIONS: Readonly<Record<string, readonly string[]>> = {
  Fornax: ["Assassination", "Mayhem", "Racket", "Spy", "Survival", "Void Cascade"],
  Perita: ["Assassination", "Convoy", "Engineer Defense", "Exterminate", "Harvest", "Survival"],
};

/** What a Perita rule saved under the old enum labels now names: those nodes
 *  used to read "Defense" (Coral) and "Mobile Defense" (Silica). */
const PERITA_RENAMED_MISSIONS: Readonly<Record<string, string>> = {
  defense: "Harvest",
  "mobile defense": "Engineer Defense",
};

/** Own keys only: a node id or saved value such as "constructor" must not
 *  resolve to an inherited Object member. */
function ownLabel(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

/** The game's name for a node whose mission DE files under another enum. */
export function nodeMissionLabel(nodeId: string): string | undefined {
  return ownLabel(NODE_MISSION_LABELS, nodeId);
}

/** Keeps a saved Perita rule pointing at the same node after the rename. */
export function migrateFissureRuleMission(missionType: string, planet: string): string {
  if (planet.trim().toLowerCase() !== "perita") return missionType;
  return ownLabel(PERITA_RENAMED_MISSIONS, missionLabelKey(missionType)) ?? missionType;
}

/** Missions that only run on one planet, so picking one narrows the planet list. */
const PLANET_ONLY_MISSIONS: Readonly<Record<string, string>> = {
  Convoy: "Perita",
  "Engineer Defense": "Perita",
  Harvest: "Perita",
  Mayhem: "Fornax",
  Racket: "Fornax",
};

/** Mission types a void fissure or void storm can run, in the exact labels the
 *  parser emits. Skirmish, Volatile and Orphix come from railjack nodes only;
 *  Defense, Exterminate, Spy and Survival match a normal fissure and a void
 *  storm alike, because a rule carries no railjack flag. */
export const FISSURE_MISSION_TYPES: readonly string[] = [
  "Alchemy",
  // Assassination and Defection stay listed because the old dropdown offered
  // them: saved rules render read-only and match by label, but dropping either
  // would stop the user picking it again.
  "Assassination",
  "Assault",
  "Capture",
  "Convoy",
  "Defection",
  "Defense",
  "Disruption",
  "Engineer Defense",
  "Excavation",
  "Exterminate",
  "Harvest",
  "Hijack",
  "Hive",
  "Infested Salvage",
  "Interception",
  "Mayhem",
  "Mobile Defense",
  "Orphix",
  "Racket",
  "Rescue",
  "Sabotage",
  "Skirmish",
  "Spy",
  "Survival",
  "Void Armageddon",
  "Void Cascade",
  "Void Flood",
  "Volatile",
];

/** Rules saved before the parser switched to DE's wording keep working. */
const MISSION_LABEL_ALIASES: Readonly<Record<string, string>> = {
  extermination: "exterminate",
  "open world": "free roam",
};

function missionLabelKey(label: string): string {
  const normalized = label.trim().toLowerCase().replace(/\s+/g, " ");
  return Object.prototype.hasOwnProperty.call(MISSION_LABEL_ALIASES, normalized)
    ? MISSION_LABEL_ALIASES[normalized]
    : normalized;
}

/** True when an alert rule's stored mission type covers an emitted fissure label. */
export function missionTypeMatches(ruleValue: string, emittedLabel: string): boolean {
  if (typeof ruleValue !== "string" || ruleValue === "" || ruleValue === "any") return true;
  if (typeof emittedLabel !== "string") return false;
  return missionLabelKey(ruleValue) === missionLabelKey(emittedLabel);
}

/** Fissure missions to offer once a planet is picked: that planet's own list,
 *  or everything except the missions that only run somewhere else. */
export function fissureMissionsForPlanet(planet: string): readonly string[] {
  if (!planet || planet === "any") return FISSURE_MISSION_TYPES;
  const own = PLANET_FISSURE_MISSIONS[planet];
  if (own) return FISSURE_MISSION_TYPES.filter((m) => own.includes(m));
  return FISSURE_MISSION_TYPES.filter((m) => {
    const home = PLANET_ONLY_MISSIONS[m];
    return !home || home === planet;
  });
}

/** Planets to offer once a mission is picked: its home planet for a
 *  single-planet mission, otherwise every planet whose list allows it. */
export function fissurePlanetsForMission(
  mission: string,
  planets: readonly string[],
): readonly string[] {
  if (!mission || mission === "any") return planets;
  const home = PLANET_ONLY_MISSIONS[mission];
  if (home) return planets.filter((p) => p === home);
  return planets.filter((p) => {
    const own = PLANET_FISSURE_MISSIONS[p];
    return !own || own.includes(mission);
  });
}
