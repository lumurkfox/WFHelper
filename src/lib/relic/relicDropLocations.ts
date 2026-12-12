import type { RelicDropLocation, RelicGroup } from "../../types/relics.js";
import { formatDropChance } from "../dropDisplay.js";
import type { Translator } from "../i18n.js";

type FarmSummary =
  | { kind: "locations"; shown: RelicDropLocation[]; more: number }
  | { kind: "vaulted"; varzia: boolean }
  | { kind: "unknown" };

export function relicFarmSummary(
  { vaulted, dropLocations }: Pick<RelicGroup, "vaulted" | "dropLocations">,
  varzia: boolean | undefined,
  limit?: number,
): FarmSummary {
  if (vaulted) return { kind: "vaulted", varzia: varzia === true };
  if (!dropLocations?.length) return { kind: "unknown" };

  const shown = dropLocations.slice(0, limit);
  return { kind: "locations", shown, more: dropLocations.length - shown.length };
}

function parseLocation(location: string) {
  const match = /^([^/]+)\/([^/()]+)\(([^()]+)\)$/.exec(location.trim());
  const planet = match?.[1]?.trim();
  const node = match?.[2]?.trim();
  const mission = match?.[3]?.trim();
  return planet && node && mission
    ? { node, planet, mission }
    : { node: location, planet: "", mission: "" };
}

export function formatRelicDropLocation(drop: RelicDropLocation, tr: Translator) {
  const parts = parseLocation(drop.location);
  const { node, planet } = parts;
  const fields = [planet ? `${node} (${planet})` : node];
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

export function relicFarmLine(summary: FarmSummary, tr: Translator): string {
  if (summary.kind !== "locations") return relicFarmStatus(summary, tr);

  const best = formatRelicDropLocation(summary.shown[0], tr).label;
  const count = summary.shown.length - 1 + summary.more;
  return count ? best + " " + tr("common.moreCount", { count }) : best;
}

export function relicFarmTooltip(summary: FarmSummary, tr: Translator): string {
  const lines = [tr("relics.farm.where")];
  if (summary.kind === "locations") {
    for (const drop of summary.shown) lines.push(formatRelicDropLocation(drop, tr).label);
    if (summary.more) lines.push(tr("common.moreCount", { count: summary.more }));
  } else {
    lines.push(relicFarmStatus(summary, tr));
  }
  return lines.join("\n");
}
