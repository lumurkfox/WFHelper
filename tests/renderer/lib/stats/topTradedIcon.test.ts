import { describe, expect, it } from "vitest";

import { topTradedIconFallback } from "../../../../src/lib/stats/topTradedIcon.js";
import type { ItemDbLookup } from "../../../../src/types/ipc.js";

const itemDb: ItemDbLookup = {
  forma: { deTexture: "/Lotus/Interface/Forma.png", imageUrl: "mirror.png" },
  serration: { deTexture: "/Lotus/Interface/Serration.png", cardArt: true, imageUrl: "card.png" },
  cell: { imageUrl: "cell.png" },
};

describe("top traded icon fallback", () => {
  it("prefers DE's texture over the mirror image", () => {
    expect(topTradedIconFallback("forma", itemDb)).toBe(
      "https://content.warframe.com/PublicExport/Lotus/Interface/Forma.png",
    );
  });

  it("keeps framed card art even when a DE texture exists", () => {
    expect(topTradedIconFallback("serration", itemDb)).toBe("card.png");
  });

  it("uses the database image when there is no DE texture", () => {
    expect(topTradedIconFallback("cell", itemDb)).toBe("cell.png");
  });

  it("returns null for an unresolved key", () => {
    expect(topTradedIconFallback(null, itemDb)).toBeNull();
  });

  it("returns null for a missing database entry", () => {
    expect(topTradedIconFallback("missing", itemDb)).toBeNull();
  });
});
