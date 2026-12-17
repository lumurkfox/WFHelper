import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { test, expect, type Locator, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { createOfflineScenario } from "./offlineScenario";

const MANIFESTS = "/Lotus/Types/Game/VendorManifests/";
const TASKS = "/Lotus/Types/StoreItems/Packages/Tasks/Zariman/AchimedeanTask";
const DECOS = "/Lotus/StoreItems/Types/Items/ShipDecos/EntratiLabs/ORKxLab";
const HOUR = 3_600_000;

const date = (ms: number) => ({ $date: { $numberLong: String(ms) } });

/** getVendorInfo answers in the shape open-source servers use for the game. */
function vendorAnswer(typeName: string, items: string[], expiry: number) {
  return {
    VendorInfo: {
      _id: { $oid: "000000000000000000000000" },
      TypeName: typeName,
      ItemManifest: items.map((storeItem, index) => ({
        StoreItem: storeItem,
        ItemPrices: [],
        Bin: `BIN_${index}`,
        QuantityMultiplier: 1,
        Expiry: date(expiry),
        PurchaseQuantityLimit: 1,
        AllowMultipurchase: false,
        Id: { $oid: String(index).padStart(24, "0") },
      })),
      Expiry: date(expiry),
    },
  };
}

test.describe("Syndicate vendors with live stock", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let scenario: ReturnType<typeof createOfflineScenario>;
  let page: Page;
  let fixtureDir: string;

  test.beforeAll(async () => {
    // Offer icons fall back to browse.wf, which the sandbox answers with nothing.
    scenario = createOfflineScenario("world-darvo", [
      { pattern: "^https://browse\\.wf/Lotus/Interface/", status: 404, body: {} },
    ]);
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-vendor-live-"));
    const fixtures = path.join(fixtureDir, "vendors.json");
    fs.writeFileSync(
      fixtures,
      JSON.stringify({
        [MANIFESTS + "Zariman/ZarimanCommisionsManifestArchimedean"]: vendorAnswer(
          MANIFESTS + "Zariman/ZarimanCommisionsManifestArchimedean",
          [TASKS + "A", TASKS + "C"],
          scenario.now + 3 * HOUR,
        ),
        [MANIFESTS + "EntratiLabs/EntratiLabVendorManifest"]: vendorAnswer(
          MANIFESTS + "EntratiLabs/EntratiLabVendorManifest",
          [DECOS + "ChairA", DECOS + "Stool"],
          scenario.now + 20 * HOUR,
        ),
      }),
    );
    harness = await launchElectronTestHarness("wfh-vendor-live-e2e-", {
      ...scenario,
      env: { WFHELPER_VENDOR_FIXTURES: fixtures },
      inventory: { Suits: [], Affiliations: [] },
    });
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness).finally(() => scenario.dispose());
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  });

  test.afterEach(() => scenario.assertNoUnexpectedRequests());

  const view = () => page.locator("[data-syndicates-view]");

  async function openVendor(tag: string): Promise<Locator> {
    await openView(page, "syndicates");
    await expect(view()).toBeVisible({ timeout: 30_000 });
    const back = view().locator("[data-syndicate-back]");
    if (await back.isVisible()) await back.click();
    await view().locator('[data-tour-tab="openWorlds"]').click();
    await view().locator(`[data-syndicate-card="${tag}"]`).getByRole("button").click();
    const detail = view().locator(`[data-syndicate-detail="${tag}"]`);
    await detail.locator('[data-syndicate-section-tab="vendor"]').click();
    const panel = detail.locator('[data-syndicate-section="vendor"]');
    await expect(panel).toBeVisible();
    return panel;
  }

  test("Yonta's commissions count down to DE's expiry and show what is on sale", async () => {
    const panel = await openVendor("ZarimanSyndicate");
    const commissions = panel.locator('[data-vendor-group="commissions"]');
    await expect(commissions.locator("[data-vendor-countdown]")).toHaveText(
      "Next rotation in 3h 0m",
    );
    await expect(commissions.locator("[data-vendor-untimed]")).toHaveCount(0);
    await expect(commissions.locator("[data-vendor-on-sale]")).toHaveText("On sale now");
    await expect(commissions.locator("[data-vendor-on-sale-items] > *")).toHaveCount(2);
    await expect(commissions.locator("[data-vendor-possible]")).toHaveText("Possible stock");
    await expect(panel.locator("[data-vendor-full-list]")).toHaveCount(0);
    await expect(panel.locator("[data-vendor-live-list]")).toHaveText(
      "On sale now is what Archimedean Yonta sells this rotation, as the game reports it for your account. Possible stock lists everything else Archimedean Yonta can offer.",
    );
    // The weekly pool has no live answer and keeps its bundled view.
    const weekly = panel.locator('[data-vendor-group="weeklyLimits"]');
    await expect(weekly.locator("[data-vendor-on-sale]")).toHaveCount(0);
    await expect(weekly.locator("[data-vendor-possible]")).toHaveText("Possible stock");
  });

  test("Bird 3's decor counts down while Loid without an answer stays untimed", async () => {
    const panel = await openVendor("EntratiLabSyndicate");
    const bird = panel.locator("[data-syndicate-vendor]").filter({ hasText: "Bird 3" });
    const decor = bird.locator('[data-vendor-group="decor"]');
    await expect(decor.locator("[data-vendor-countdown]")).toHaveText("Next rotation in 20h 0m");
    await expect(decor.locator("[data-vendor-on-sale-items] > *")).toHaveCount(2);
    const loid = panel.locator("[data-syndicate-vendor]").filter({ hasText: "Loid" });
    const commissions = loid.locator('[data-vendor-group="commissions"]');
    await expect(commissions.locator("[data-vendor-countdown]")).toHaveCount(0);
    await expect(commissions.locator("[data-vendor-untimed]")).toHaveText(
      "No countdown: the game does not publish when this cycle started.",
    );
    await expect(loid.locator("[data-vendor-full-list]")).toHaveCount(1);
    await expect(loid.locator("[data-vendor-on-sale]")).toHaveCount(0);
  });
});
