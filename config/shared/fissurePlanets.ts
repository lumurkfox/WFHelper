/** Planets the fissure-alert picker offers, in the English the world-state parser
 *  puts in a node's "(Planet)" suffix. The alert matcher compares against that
 *  suffix and the label table translates these names, so both read this list.
 *  Fornax and Perita are the Tau system's nodes, named from DE's live region export. */
export const FISSURE_PLANETS = [
  "Ceres",
  "Earth",
  "Eris",
  "Europa",
  "Jupiter",
  "Kuva Fortress",
  "Lua",
  "Mars",
  "Mercury",
  "Neptune",
  "Phobos",
  "Pluto",
  "Saturn",
  "Sedna",
  "Uranus",
  "Venus",
  "Void",
  "Zariman",
  "Deimos",
  "Fornax",
  "Perita",
] as const;

/** Tau nodes by id, from DE's live region export (2026-12-14). The bundled
 *  region table lacks them, so until live names load a label is the bare id. */
const TAU_NODE_PLANETS: Readonly<Record<string, string>> = {
  TauNode102: "Fornax",
  TauNode104: "Fornax",
  TauNode112: "Fornax",
  TauNode120: "Fornax",
  TauNode122: "Fornax",
  TauNode124: "Fornax",
  TauNode151: "Perita",
  TauNode152: "Perita",
  TauNode153: "Perita",
  TauNode154: "Perita",
  TauNode155: "Perita",
  TauNode156: "Perita",
};

/** Like nodeIsOnPlanet, but a Tau node whose label is still its bare id is
 *  placed by id, so a planet rule does not miss it on a cold region cache. */
export function fissureIsOnPlanet(node: string, nodeId: string, planet: string): boolean {
  if (nodeIsOnPlanet(node, planet)) return true;
  if (!Object.prototype.hasOwnProperty.call(TAU_NODE_PLANETS, nodeId)) return false;
  return TAU_NODE_PLANETS[nodeId].toLowerCase() === planet.trim().toLowerCase();
}

/** Whether a fissure's node label sits on `planet`. The parser labels nodes
 *  "Marduk, Void"; "Marduk (Void)" is the region table's own form and is kept so
 *  either spelling matches. The whole suffix must match, so "Void" never matches
 *  a node on "Kuva Fortress" and "Lua" never matches part of another name. */
export function nodeIsOnPlanet(node: string, planet: string): boolean {
  const label = node.trim().toLowerCase();
  const want = planet.trim().toLowerCase();
  if (!want) return false;
  return label.endsWith(`, ${want}`) || label.endsWith(`(${want})`);
}
