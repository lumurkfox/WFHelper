import { asRecord } from "../config/shared/objectValidation";
import { scanPepExport } from "./bundledGameData";

const DETHCUBE = "/Lotus/Types/Sentinels/SentinelPowersuits/DethCubePowerSuit";
const TRAINING = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier";

// No export lists these items, so we maintain their names and icon sources by hand.
export const UNLISTED_ITEMS = [
  {
    uniqueName: "/Lotus/Types/Sentinels/SentinelPrecepts/BoomStick",
    name: "Boom Stick",
    category: "Mod",
    type: "Companion Mod",
    iconFrom: DETHCUBE,
  },
  {
    uniqueName: "/Lotus/Types/Sentinels/SentinelPrecepts/SwiftDeth",
    name: "Swift Deth",
    category: "Mod",
    type: "Companion Mod",
    iconFrom: DETHCUBE,
  },
  {
    uniqueName: `${TRAINING}/OperatorTrainingAmpWeapon`,
    name: "Mote Amp",
    category: "Misc",
    iconFrom: `${TRAINING}/SentAmpTrainingBarrel`,
  },
] as const;

function readIconSources(exportName: string): Record<string, string> {
  const rows = scanPepExport(exportName);
  const sources: Record<string, string> = Object.create(null);
  for (const [uniqueName, row] of Object.entries(rows ?? {})) {
    const icon = asRecord(row)?.icon;
    if (typeof icon === "string" && icon) {
      sources[uniqueName] = "https://browse.wf" + icon;
    }
  }
  return sources;
}

export function readBoosterIconSources(): Record<string, string> {
  // Read DE's booster export here because the item database does not load it.
  return readIconSources("ExportBoosters");
}

let packIconSources: Record<string, string> | undefined;

export function packIconSource(uniqueName: string): string | null {
  packIconSources ??= Object.assign(
    readIconSources("ExportBundles"),
    readIconSources("ExportBoosterPacks"),
  );
  return packIconSources[uniqueName] ?? null;
}

export function borrowedIconUrl(
  uniqueName: string,
  items: Readonly<Record<string, { imageUrl: string | null }>>,
): string | null {
  const row = UNLISTED_ITEMS.find((item) => item.uniqueName === uniqueName);
  if (row) return items[row.iconFrom]?.imageUrl ?? null;

  // A store wrapper sells the underlying item itself, so its art is exact.
  if (uniqueName.includes("/StoreItems/")) {
    return items[uniqueName.replace("/StoreItems/", "/")]?.imageUrl || null;
  }
  return null;
}
