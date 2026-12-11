import { describe, expect, it } from "vitest";

import { buildDeImageFallbacks } from "../../../src/lib/deImageFallback.js";

describe("buildDeImageFallbacks", () => {
  it("maps a mirrored icon to DE's hashed copy of the same texture", () => {
    const fallbacks = buildDeImageFallbacks({
      "/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeBlueprint": {
        name: "Citrine Prime Blueprint",
        imageUrl: "https://assets.wfhelper.com/icons/abc.png",
        deTexture: "/Lotus/Interface/Icons/StoreIcons/Primes/CitrinePrime.png!00_zSO43X+pf",
      },
      "/Lotus/Weapons/NoTexture": { name: "No Texture", imageUrl: "https://x/y.png" },
      "/Lotus/Weapons/NoImage": { name: "No Image", deTexture: "/Lotus/a.png!00_b" },
    });
    expect([...fallbacks]).toEqual([
      [
        "https://assets.wfhelper.com/icons/abc.png",
        "https://content.warframe.com/PublicExport/Lotus/Interface/Icons/StoreIcons/Primes/CitrinePrime.png!00_zSO43X+pf",
      ],
    ]);
  });
});
