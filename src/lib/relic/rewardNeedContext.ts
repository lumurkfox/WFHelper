import { stripQuantityPrefix } from "../../../config/shared/quantityPrefix.js";
import type { FoundryData, MasteryData, ParsedItem } from "../../types/inventory.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import type { RelicReward } from "../../types/relics.js";
import { foundryBuildProducts } from "../inventory/foundryResources.js";
import { buildMasteryLookup } from "../masteryLookup.js";
import type { RewardNeedContext } from "./rewardNeed.js";

// Relic rewards carry the count in the name ("2X Forma Blueprint", "1200X Kuva").
export function rewardLookupNameKeys(value: string): string[] {
  const normalized = stripQuantityPrefix(value)
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const nameKey = normalized === "riven silver" ? "riven sliver" : normalized;
  if (!nameKey) return [];

  const withoutBlueprint = nameKey.replace(/ blueprint$/i, "");
  return withoutBlueprint !== nameKey ? [nameKey, withoutBlueprint] : [nameKey];
}

function normalizeOwnedRewardName(value: string): string {
  const keys = rewardLookupNameKeys(value);
  return keys[keys.length - 1] ?? "";
}

export function normalizeRewardSlug(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function buildRewardGameRefsBySlug(wfmItems: WfmItemsLookup): Record<string, string> {
  const gameRefBySlug: Record<string, string> = {};
  for (const entry of Object.values(wfmItems || {})) {
    if (!entry || typeof entry !== "object") continue;
    const slug = normalizeRewardSlug(entry.url_name);
    const gameRef = typeof entry.gameRef === "string" ? entry.gameRef.trim() : "";
    if (slug && gameRef && !gameRefBySlug[slug]) gameRefBySlug[slug] = gameRef;
  }
  return gameRefBySlug;
}

interface RewardNeedInputs {
  safety: RewardNeedContext["safety"];
  foundry: FoundryData;
  masteryData: MasteryData | null;
  parsedItems: readonly Pick<ParsedItem, "amount" | "internalName" | "name">[];
  gameRefBySlug: Readonly<Record<string, string>>;
}

export function buildRewardNeedContext({
  safety,
  foundry,
  masteryData,
  parsedItems,
  gameRefBySlug,
}: RewardNeedInputs): RewardNeedContext {
  const internalNames: Record<string, true> = {};
  const names: Record<string, true> = {};
  for (const item of parsedItems || []) {
    if ((item.amount ?? 1) <= 0) continue;
    if (typeof item.internalName === "string" && item.internalName.trim().length > 0) {
      internalNames[item.internalName] = true;
    }
    if (typeof item.name === "string" && item.name.trim().length > 0) {
      names[normalizeOwnedRewardName(item.name)] = true;
    }
  }

  function gameRefOf(reward: RelicReward): string | undefined {
    const slug = normalizeRewardSlug(reward.urlName);
    return slug ? gameRefBySlug[slug] : undefined;
  }

  return {
    safety,
    building: foundryBuildProducts(foundry),
    mastery: buildMasteryLookup(masteryData).byUniqueName,
    uniqueNameOf: (reward) => {
      const uniqueName = typeof reward.uniqueName === "string" ? reward.uniqueName.trim() : "";
      return uniqueName || gameRefOf(reward) || null;
    },
    ownedByName: (reward) => {
      const gameRef = gameRefOf(reward);
      return Boolean(
        (gameRef && internalNames[gameRef]) || names[normalizeOwnedRewardName(reward.name)],
      );
    },
  };
}
