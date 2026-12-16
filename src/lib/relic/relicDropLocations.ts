import type { RelicDropLocation, RelicGroup } from "../../types/relics.js";
import { formatDropChance } from "../dropDisplay.js";
import type { Translator } from "../i18n.js";

type FarmSummary =
  | {
      kind: "locations";
      shown: RelicDropLocation[];
      more: number;
      outdated: boolean;
      hasRotation: boolean;
    }
  | { kind: "vaulted"; varzia: boolean }
  | { kind: "unknown" };

export function relicFarmSummary(
  {
    vaulted,
    dropLocations,
    dropLocationTotal,
    dropLocationsOutdated,
  }: Pick<RelicGroup, "vaulted" | "dropLocations" | "dropLocationTotal" | "dropLocationsOutdated">,
  varzia: boolean | undefined,
  limit?: number,
): FarmSummary {
  if (vaulted) return { kind: "vaulted", varzia: varzia === true };
  if (!dropLocations?.length) return { kind: "unknown" };

  const shown = dropLocations.slice(0, limit);
  return {
    kind: "locations",
    shown,
    more: (dropLocationTotal ?? dropLocations.length) - shown.length,
    outdated: dropLocationsOutdated === true,
    hasRotation: shown.some((drop) => Boolean(drop.rotation)),
  };
}

function parseLocation(location: string) {
  const source = location.trim();
  const match = /^(?:([^/,]+),\s*)?([^/,]+)\/([^/()]+)\(([^()]+)\)$/.exec(source);
  const region = match?.[1]?.trim();
  const planet = match?.[2]?.trim();
  const node = match?.[3]?.trim();
  const mission = match?.[4]?.trim();
  if (planet && node && mission) return { node, planet, mission, region };

  const storm = /^(Void Storm)\s*\(([^()]+)\)$/.exec(source);
  if (storm) return { node: storm[1], planet: storm[2].trim(), mission: "" };

  return { node: location, planet: "", mission: "" };
}

export function formatRelicDropLocation(drop: RelicDropLocation, tr: Translator) {
  const { region, ...parts } = parseLocation(drop.location);
  const { node, planet } = parts;
  const place = planet ? `${node} (${planet})` : node;
  const fields = [region ? `${region}, ${place}` : place];
  if (drop.rotation) fields.push(tr("relics.farm.rotation", { rotation: drop.rotation }));
  fields.push(formatDropChance(drop.chance));
  return { ...parts, label: fields.join(tr("relics.farm.separator")) };
}

export function relicFarmStatus(
  summary: Exclude<FarmSummary, { kind: "locations" }>,
  tr: Translator,
): string {
  if (summary.kind === "unknown") return tr("relics.farm.unknown");
  const status = tr("relics.farm.vaulted");
  return summary.varzia ? status + tr("relics.farm.separator") + tr("relics.farm.varzia") : status;
}

/** The detail window's "not farmable · Varzia sells it" line for a vaulted relic
 *  Varzia sells right now, null otherwise. Relic cards show it as their hint. */
export function relicVarziaHint(
  group: Pick<
    RelicGroup,
    "vaulted" | "dropLocations" | "dropLocationTotal" | "dropLocationsOutdated"
  >,
  varzia: boolean | undefined,
  tr: Translator,
): string | null {
  const summary = relicFarmSummary(group, varzia);
  return summary.kind === "vaulted" && summary.varzia ? relicFarmStatus(summary, tr) : null;
}

export function relicFarmLine(summary: FarmSummary, tr: Translator): string {
  if (summary.kind !== "locations") return relicFarmStatus(summary, tr);

  const best = formatRelicDropLocation(summary.shown[0], tr).label;
  const count = summary.shown.length - 1 + summary.more;
  const line = count ? best + " " + tr("common.moreCount", { count }) : best;
  return summary.outdated
    ? line + tr("relics.farm.separator") + tr("relics.farm.outdatedShort")
    : line;
}

export function relicFarmTooltip(summary: FarmSummary, tr: Translator): string {
  const lines = [tr("relics.farm.where")];
  if (summary.kind === "locations") {
    for (const drop of summary.shown) lines.push(formatRelicDropLocation(drop, tr).label);
    if (summary.more) lines.push(tr("common.moreCount", { count: summary.more }));
    if (summary.outdated) lines.push(tr("relics.farm.outdated"));
    if (summary.hasRotation) lines.push(tr("relics.farm.rotationHint"));
  } else {
    lines.push(relicFarmStatus(summary, tr));
  }
  return lines.join("\n");
}
