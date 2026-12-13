import { expect, it } from "vitest";

import { deTextureUrl } from "../../config/shared/deTextureUrl";

it("encodes spaces and preserves the texture suffix", () => {
  expect(deTextureUrl("/Lotus/Interface/Item Icon.png!00_")).toBe(
    "https://content.warframe.com/PublicExport/Lotus/Interface/Item%20Icon.png!00_",
  );
});
