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
