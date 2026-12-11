import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";
import { DB_GET_WORLD_STATE } from "../config/shared/ipcChannels";
import type { WorldStateRaw } from "../services/types/gameData";
import type { WorldState } from "../src/types/world";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  writeHarnessInventory,
  type ElectronTestHarness,
} from "./electronTestHarness";

test("Archon Hunt names the boss and its shard reward", async () => {
  const harness = await launchElectronTestHarness("wfh-archon-shard-e2e-");
  const page = harness.page;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await evaluateInMain(
      harness.app,
      ({ app, ipcMain }, channel) => {
        const moduleApi = process.getBuiltinModule("module") as typeof import("node:module");
        const load = moduleApi.createRequire(`${app.getAppPath()}/.electron-build/main.js`);
        const parser = load("./services/worldStateParser.js") as {
          parseRaw: (raw: WorldStateRaw) => WorldState;
        };
        const world = parser.parseRaw({
          LiteSorties: [
            {
              _id: { $oid: "archon-shard-fixture" },
              Activation: { $date: { $numberLong: String(Date.now() - 60_000) } },
              Expiry: { $date: { $numberLong: String(Date.now() + 86_400_000) } },
              Boss: "SORTIE_BOSS_NIRA",
              Missions: [{ node: "SolNode25", missionType: "MT_RESCUE" }],
            },
          ],
        });
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => world);
      },
      DB_GET_WORLD_STATE,
    );
    await setLayoutViewport(page, 1440, 1000);
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    await page.locator("[data-tracker-search]").fill("Archon");
    const row = page.locator('[data-task="archonHunt"]').locator("xpath=ancestor::div[1]");
    await expect(row).toContainText("Nira");
    await expect(row).toContainText("Amber Archon Shard");
    await row.locator('[data-task-expand="archonHunt"]').click();
    await expect(page.locator(".dailies-sublist")).toContainText("Callisto (Jupiter)");
    await page.screenshot({
      path: test.info().outputPath("archon-shard.png"),
      animations: "disabled",
    });
    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});

// Each test is self-contained: a failed test restarts the worker, which re-runs
// beforeAll with a fresh sandbox and empty localStorage.
test.describe("World dailies tracker", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-dailies-e2e-");
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  async function openDailies(): Promise<void> {
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    await expect(page.locator('[data-task-meta="daily"]')).toBeVisible();
  }

  function task(id: string) {
    return page.locator(`[data-task="${id}"]`);
  }

  function taskRow(id: string) {
    return page.locator(`[data-task="${id}"]`).locator("xpath=ancestor::div[1]");
  }

  // An earlier test in this worker may have left edit mode on without leaving
  // the dailies tab, so toggling blind could flip it the wrong way.
  async function setEditing(on: boolean): Promise<void> {
    const toggle = page.locator("[data-tracker-edit]");
    if ((await toggle.getAttribute("aria-pressed")) !== String(on)) await toggle.click();
  }

  test("the World tab offers the tracker as its own sub-tab", async () => {
    await openView(page, "world");
    await expect(page.locator('[data-tour-tab="dailies"]')).toBeVisible();
  });

  test("search narrows the visible tasks", async () => {
    await openDailies();
    const search = page.locator("[data-tracker-search]");

    await search.fill("netracell");
    await expect(task("netracells")).toHaveCount(1);
    await expect(task("clem")).toHaveCount(0);

    await search.fill("");
    await expect(task("clem")).toHaveCount(1);
  });

  test("ticks a task and keeps it across view switches", async () => {
    await openDailies();

    await expect(task("clem")).not.toBeChecked();
    await task("clem").check();
    await expect(task("clem")).toBeChecked();

    await openView(page, "settings");
    await openDailies();
    await expect(task("clem")).toBeChecked();
  });

  test("counts a multi-run task up to its target", async () => {
    await openDailies();
    const row = taskRow("netracells");

    await row.locator("[data-task-inc]").click();
    await expect(row).toContainText("1/5");
    await expect(task("netracells")).not.toBeChecked();

    await row.locator("[data-task-dec]").click();
    await expect(row).toContainText("0/5");

    await task("netracells").check();
    await expect(row).toContainText("5/5");
  });

  test("clears progress recorded in an earlier period", async () => {
    await openDailies();
    await task("deepArchimedea").check();
    await expect(task("deepArchimedea")).toBeChecked();

    // Rewrite the stored period key to a window that has already passed.
    await page.evaluate(() => {
      const raw = localStorage.getItem("world-dailies");
      if (!raw) throw new Error("tracker state was never persisted");
      const state = JSON.parse(raw) as {
        progress: Record<string, { key: string; count: number }>;
      };
      state.progress.deepArchimedea.key = "weekly:2020-01-06T00:00:00.000Z";
      localStorage.setItem("world-dailies", JSON.stringify(state));
    });

    await page.reload();
    await openDailies();
    await expect(task("deepArchimedea")).not.toBeChecked();
  });

  test("adds and removes a custom task", async () => {
    await openDailies();
    await setEditing(true);

    await page.locator("[data-task-name]").fill("Kuva farm");
    await page.locator("[data-task-add]").click();

    const custom = page.locator('[data-task^="custom:"]');
    await expect(custom).toHaveCount(1);
    await expect(custom.locator("xpath=ancestor::div[1]")).toContainText("Kuva farm");

    await custom.locator("xpath=ancestor::div[1]").locator("[data-task-remove]").click();
    await expect(custom).toHaveCount(0);
  });

  test("hides a built-in task from the list", async () => {
    await openDailies();
    await setEditing(true);

    await taskRow("clem").locator("[data-task-hide]").click();
    await setEditing(false);

    await expect(task("clem")).toHaveCount(0);
    await expect(task("netracells")).toHaveCount(1);
  });

  test("syncs completion from the inventory", async () => {
    const weekAhead = String(Date.now() + 7 * 86_400_000);
    writeHarnessInventory(harness, {
      Suits: [],
      DailyAffiliation: 0,
      DailyFocus: 125_000,
      EntratiVaultCountLastPeriod: 2,
      EntratiVaultCountResetDate: { $date: { $numberLong: weekAhead } },
      PeriodicMissionCompletions: [
        { date: { $date: { $numberLong: weekAhead } }, tag: "TreasureHuntD" },
      ],
    });

    await openDailies();
    // Capped standing ticks itself and turns the checkbox read-only.
    await expect(task("syndicateStanding")).toBeChecked({ timeout: 30_000 });
    await expect(task("syndicateStanding")).toBeDisabled();
    // The weekly Ayatan hunt completion arrives via PeriodicMissionCompletions.
    await expect(task("ayatanHunt")).toBeChecked();
    await expect(task("ayatanHunt")).toBeDisabled();
    // Focus is not capped: stays open and surfaces the remaining pool.
    await expect(task("dailyFocus")).not.toBeChecked();
    await expect(taskRow("dailyFocus")).toContainText(/125[.,\s]000/);

    // Synced netracell runs are a floor the manual counter cannot go below.
    if (await task("netracells").isChecked()) await task("netracells").uncheck();
    const row = taskRow("netracells");
    await expect(row).toContainText("2/5");
    await expect(row.locator("[data-task-dec]")).toBeDisabled();
  });
});

// Made-up: no data release ships it, so the export has no metadata for it.
const UNKNOWN_NIGHTWAVE_CHALLENGE =
  "/Lotus/Types/Challenges/Seasons/WeeklyHard/SeasonWeeklyHardOverlayOnlyTestChallenge";

test("Nightwave fixture challenge is absent from the bundled export", () => {
  const exported = JSON.parse(
    fs.readFileSync(
      path.join(
        process.cwd(),
        "node_modules",
        "warframe-public-export-plus",
        "ExportChallenges.json",
      ),
      "utf8",
    ),
  ) as Record<string, unknown>;
  expect(UNKNOWN_NIGHTWAVE_CHALLENGE in exported).toBe(false);
});

test("Nightwave objectives remove icon tokens and distinguish missing metadata", async () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-nightwave-metadata-");
    const { app, page } = harness;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await evaluateInMain(
      app,
      ({ app, ipcMain }, { channel, challengePath }) => {
        const moduleApi = process.getBuiltinModule("module") as typeof import("node:module");
        const load = moduleApi.createRequire(`${app.getAppPath()}/.electron-build/main.js`);
        const parser = load("./services/worldStateParser.js") as {
          parseRaw: (raw: WorldStateRaw) => WorldState;
        };
        const window = {
          Activation: { $date: { $numberLong: String(Date.now() - 60_000) } },
          Expiry: { $date: { $numberLong: String(Date.now() + 3_600_000) } },
        };
        const world = parser.parseRaw({
          SeasonInfo: {
            ...window,
            ActiveChallenges: [
              {
                ...window,
                _id: { $oid: "radiation" },
                Daily: true,
                Challenge:
                  "/Lotus/Types/Challenges/Seasons/Daily/SeasonDailyKillEnemiesWithRadiation",
              },
              {
                ...window,
                _id: { $oid: "unknown" },
                Challenge: challengePath,
              },
            ],
          },
        });
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => world);
      },
      { channel: DB_GET_WORLD_STATE, challengePath: UNKNOWN_NIGHTWAVE_CHALLENGE },
    );
    await setLayoutViewport(page, 1440, 1000);
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    await page.locator("[data-tracker-search]").fill("Reactor");
    const radiation = page.locator('[data-task="nw:radiation"]').locator("xpath=ancestor::div[1]");
    await expect(radiation).toContainText("Kill 150 Enemies with Radiation Damage.");
    await expect(radiation).not.toContainText("<DT_");
    await page.locator("[data-tracker-search]").fill("Overlay Only Test");
    const unknown = page.locator('[data-task="nw:unknown"]').locator("xpath=ancestor::div[1]");
    await expect(unknown).toContainText("Objective unavailable");
    await expect(unknown).toContainText("Unknown standing");
    await expect(unknown).not.toContainText("0 standing");
    await page.locator("[data-tracker-search]").fill("");
    await unknown.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: test.info().outputPath("nightwave-metadata.png"),
      animations: "disabled",
    });
    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("1999 Calendar shows all season reward days with full month dates and clean labels", async () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-calendar-1999-");
    const { app, page } = harness;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await evaluateInMain(
      app,
      ({ app, ipcMain }, channel) => {
        const moduleApi = process.getBuiltinModule("module") as typeof import("node:module");
        const load = moduleApi.createRequire(`${app.getAppPath()}/.electron-build/main.js`);
        const parser = load("./services/worldStateParser.js") as {
          parseRaw: (raw: WorldStateRaw) => WorldState;
        };
        const world = parser.parseRaw({
          KnownCalendarSeasons: [
            {
              Activation: { $date: { $numberLong: String(Date.now() - 60_000) } },
              Expiry: { $date: { $numberLong: String(Date.now() + 86_400_000) } },
              Season: "CST_FALL",
              Days: [
                {
                  day: 285,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/BoosterPacks/CalendarArtifactPack",
                    },
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Items/MiscItems/WeaponPrimaryArcaneUnlocker",
                    },
                  ],
                },
                {
                  day: 294,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Recipes/Components/FormaAuraBlueprint",
                    },
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Recipes/Components/OrokinCatalystBlueprint",
                    },
                  ],
                },
                {
                  day: 315,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Items/MiscItems/WeaponMeleeArcaneUnlocker",
                    },
                    {
                      type: "CET_REWARD",
                      reward:
                        "/Lotus/StoreItems/Types/Items/MiscItems/WeaponSecondaryArcaneUnlocker",
                    },
                  ],
                },
                {
                  day: 333,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Gameplay/NarmerSorties/ArchonCrystalNira",
                    },
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Recipes/Components/OrokinCatalystBlueprint",
                    },
                  ],
                },
                {
                  day: 350,
                  events: [
                    {
                      type: "CET_CHALLENGE",
                      challenge: "/Lotus/Types/Challenges/Calendar1999/CalendarKillEnemiesEasy",
                    },
                  ],
                },
                {
                  day: 356,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/BoosterPacks/CalendarMajorArtifactPack",
                    },
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/Types/StoreItems/Boosters/ModDropChanceBooster3DayStoreItem",
                    },
                  ],
                },
                {
                  day: 359,
                  events: [{ type: "CET_UPGRADE", upgrade: "/Lotus/Upgrades/Calendar/Armor" }],
                },
                {
                  day: 364,
                  events: [
                    {
                      type: "CET_REWARD",
                      reward:
                        "/Lotus/StoreItems/Upgrades/Mods/FusionBundles/CircuitSilverSteelPathFusionBundle",
                    },
                    {
                      type: "CET_REWARD",
                      reward: "/Lotus/StoreItems/Types/Items/MiscItems/UtilityUnlocker",
                    },
                  ],
                },
              ],
            },
          ],
        });
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => world);
      },
      DB_GET_WORLD_STATE,
    );
    await setLayoutViewport(page, 1440, 1000);
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    await page.locator("[data-tracker-search]").fill("1999");
    const row = page.locator('[data-task="calendar1999"]').locator("xpath=ancestor::div[1]");
    await expect(row).toContainText("Fall");
    await row.locator('[data-task-expand="calendar1999"]').click();
    const cal = page.locator(".dailies-cal");
    await expect(cal).toBeVisible();
    await expect(cal).toContainText("October 12");
    await expect(cal).toContainText("1x Hex Arcane");
    await expect(cal).toContainText("December 22");
    await expect(cal).toContainText("2x Hex Arcanes");
    await expect(cal).toContainText("3 Day Mod Drop Chance Booster");
    await expect(cal).toContainText("December 30");
    await expect(cal).toContainText("6,000 Endo");
    await expect(cal).toContainText("Exilus Warframe Adapter");
    await expect(cal).not.toContainText("Even the Odds");
    await expect(cal).not.toContainText("Armor");
    await expect(cal).not.toContainText("DAY");
    await cal.scrollIntoViewIfNeeded();
    await expect
      .poll(async () =>
        cal.locator("img.dailies-cal-icon").evaluateAll((imgs) => {
          const loaded = imgs.filter(
            (img) =>
              (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0,
          );
          return { total: imgs.length, loaded: loaded.length };
        }),
      )
      .toEqual({ total: 12, loaded: 12 });
    await page
      .locator(".dailies-cal")
      .locator("xpath=ancestor::div[1]")
      .screenshot({
        path: test.info().outputPath("calendar-1999.png"),
        animations: "disabled",
      });
    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
