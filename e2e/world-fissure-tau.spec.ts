import { expect, test } from "@playwright/test";

import { DB_GET_WORLD_STATE } from "../config/shared/ipcChannels";
import type { WorldState } from "../src/types/world";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setFontScale,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

interface FixtureMain {
  tauWorld: WorldState;
}

function buildWorld(now: number): WorldState {
  const expiry = new Date(now + 40 * 60_000).toISOString();
  return {
    fissures: [
      { tier: "Lith", missionType: "Capture", node: "Lares, Mercury", expiry },
      { tier: "Omnia", missionType: "Harvest", node: "Coral, Perita", expiry, isTau: true },
      {
        tier: "Omnia",
        missionType: "Survival",
        node: "Survival, Fornax",
        expiry,
        isHard: true,
        isTau: true,
      },
      {
        tier: "Meso",
        missionType: "Volatile",
        node: "Korm's Belt, Earth Proxima",
        expiry,
        isStorm: true,
      },
    ],
  };
}

test("the Tau tab lists Fornax and Perita fissures and both narrow the alert pickers", async () => {
  test.setTimeout(180_000);
  const world = buildWorld(Date.now());
  let harness: ElectronTestHarness | undefined;
  const errors: string[] = [];
  try {
    harness = await launchElectronTestHarness("wfh-world-fissure-tau-", {
      inventory: { Suits: [] },
      storage: { "world-tab": "world" },
      onPage: async (page) => {
        page.on("pageerror", (error) => errors.push(error.message));
      },
    });
    const { page, app } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, fixture) => {
        const scope = globalThis as unknown as FixtureMain;
        scope.tauWorld = fixture.world;
        ipcMain.removeHandler(fixture.channel);
        ipcMain.handle(fixture.channel, () => scope.tauWorld);
      },
      { world, channel: DB_GET_WORLD_STATE },
    );
    await setLayoutViewport(page, 1440, 1100);
    await openView(page, "world");

    const fissures = page.locator(".world-section").filter({ hasText: "Void Fissures" }).first();
    const rows = fissures.locator(".fissure-row");
    await fissures.locator('[data-segment-value="all"]').click();
    await expect(rows).toHaveCount(3);
    await fissures.screenshot({
      path: test.info().outputPath("fissures-all.png"),
      animations: "disabled",
    });

    await fissures.locator('[data-segment-value="tau"]').click();
    await expect(fissures.locator('[data-segment-value="tau"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Harvest");
    await expect(rows.nth(0)).toContainText("Coral, Perita");
    await expect(rows.nth(1)).toContainText("Survival, Fornax");
    await expect(rows.nth(1)).toContainText("SP");
    await fissures.screenshot({
      path: test.info().outputPath("fissures-tau.png"),
      animations: "disabled",
    });

    const alerts = page
      .locator("div")
      .filter({ has: page.getByRole("heading", { name: "Fissure Alerts" }) })
      .last();
    const selects = alerts.locator("select");
    const mission = selects.nth(1);
    const planet = selects.nth(3);
    await planet.selectOption("Perita");
    await expect(mission.locator("option")).toHaveText([
      "Any mission",
      "Assassination",
      "Convoy",
      "Engineer Defense",
      "Exterminate",
      "Harvest",
      "Survival",
    ]);
    await alerts.screenshot({
      path: test.info().outputPath("alerts-perita-missions.png"),
      animations: "disabled",
    });

    await planet.selectOption("any");
    await mission.selectOption("Harvest");
    await expect(planet.locator("option")).toHaveText(["Any planet", "Perita"]);
    await mission.selectOption("Defense");
    await expect(planet.locator("option", { hasText: "Perita" })).toHaveCount(0);
    await expect(planet.locator("option", { hasText: "Fornax" })).toHaveCount(0);

    await mission.selectOption("any");
    await planet.selectOption("Fornax");
    await expect(mission.locator("option")).toHaveText([
      "Any mission",
      "Assassination",
      "Mayhem",
      "Racket",
      "Spy",
      "Survival",
      "Void Cascade",
    ]);
    await alerts.screenshot({
      path: test.info().outputPath("alerts-fornax-missions.png"),
      animations: "disabled",
    });
    await planet.selectOption("any");
    await mission.selectOption("Mayhem");
    await expect(planet.locator("option")).toHaveText(["Any planet", "Fornax"]);

    // A section popout can be 360px wide at 150% text: every tab must stay on screen.
    await setFontScale(page, 1.5);
    await openView(page, "world");
    await setLayoutViewport(page, 360, 900);
    const segments = fissures.locator("[data-segment-value]");
    await expect(segments).toHaveCount(5);
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    for (const box of await segments.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    )) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    await fissures.locator('[data-segment-value="tau"]').click();
    await fissures.screenshot({
      path: test.info().outputPath("fissures-narrow-150.png"),
      animations: "disabled",
    });

    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
