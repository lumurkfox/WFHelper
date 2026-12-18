import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  CUSTOM_TIMERS_GET,
  CUSTOM_TIMERS_UPDATED,
  DB_GET_SYNDICATE_WIKI,
  DB_GET_WORLD_STATE,
} from "../config/shared/ipcChannels";
import type { WorldStateRaw } from "../services/types/gameData";
import { nextDailyResetUtc } from "../src/lib/format";
import { BUILTIN_TASKS } from "../src/lib/world/dailies";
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

const HOUR = 3_600_000;

const INVENTORY = {
  PlayerLevel: 15,
  DailyAffiliation: 20_000,
  Affiliations: [{ Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 }],
  Suits: [],
};

function intervalTimer(id: string, name: string, enabled: boolean, anchorMs: number) {
  return {
    id,
    name,
    notes: "",
    enabled,
    schedule: { kind: "interval", hours: 24, anchorMs },
  };
}

async function openDashboard(page: Page): Promise<void> {
  await openView(page, "dashboard");
  await expect(page.locator('[data-layout-grid="dashboard"]')).toBeVisible({ timeout: 30_000 });
}

async function shoot(page: Page, name: string): Promise<void> {
  for (const id of ["dailies", "customTimers"]) {
    await page.locator(`[data-widget="widget.${id}"]`).screenshot({
      path: test.info().outputPath(`${name}-${id}.png`),
      animations: "disabled",
    });
  }
}

test("the dashboard dailies and timer cards say when there is nothing to show", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-dash-dailies-empty-", {
    storage: {
      "world-dailies": JSON.stringify({
        progress: {},
        hidden: BUILTIN_TASKS.map((task) => task.id),
        periods: {},
        custom: [],
        seq: 0,
      }),
    },
  });
  try {
    const { page } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openDashboard(page);

    // Nothing tracked is its own state, not "everything is done".
    const dailies = page.locator('[data-widget="widget.dailies"]');
    await expect(dailies.locator('[data-widget-empty="widget.dailies"]')).toContainText(
      "No daily or weekly tasks tracked.",
    );
    await expect(dailies).not.toContainText("are done until the next reset");
    await expect(dailies.locator("[data-dailies-pending]")).toHaveCount(0);
    await expect(dailies.locator('[data-widget-open-empty="widget.dailies"]')).toBeVisible();

    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator('[data-widget-empty="widget.customTimers"]')).toContainText(
      "No timers yet",
    );
    await shoot(page, "dashboard-empty");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the dailies card follows edits saved from another window", async () => {
  test.setTimeout(180_000);
  const hidden = BUILTIN_TASKS.map((task) => task.id);
  const harness = await launchElectronTestHarness("wfh-dash-dailies-sync-", {
    storage: {
      "world-dailies": JSON.stringify({ progress: {}, hidden, periods: {}, custom: [], seq: 0 }),
    },
  });
  try {
    const { page } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openDashboard(page);
    const dailies = page.locator('[data-widget="widget.dailies"]');
    await expect(dailies.locator('[data-widget-empty="widget.dailies"]')).toBeVisible();

    // A popped-out Dailies tab saves to the same storage and the other windows
    // are told with a storage event, which is replayed here.
    const save = (state: unknown) =>
      page.evaluate((next) => {
        localStorage.setItem("world-dailies", JSON.stringify(next));
        window.dispatchEvent(new StorageEvent("storage", { key: "world-dailies" }));
      }, state);
    const task = { id: "c1", label: "Feed the kubrow", period: "daily", target: 1 };

    await save({ progress: {}, hidden, periods: {}, custom: [task], seq: 1 });
    await expect(dailies.locator('[data-dailies-group="daily"]')).toContainText("0/1");
    await expect(dailies.locator('[data-dailies-pending="c1"]')).toContainText("Feed the kubrow");

    const key = `daily:${nextDailyResetUtc(new Date()).toISOString()}`;
    await save({
      progress: { c1: { key, count: 1 } },
      hidden,
      periods: {},
      custom: [task],
      seq: 1,
    });
    await expect(dailies.locator('[data-dailies-group="daily"]')).toContainText("1/1");
    await expect(dailies.locator("[data-dailies-pending]")).toHaveCount(0);
    await expect(dailies).toContainText("Daily and weekly tasks are done until the next reset.");
    await shoot(page, "dashboard-all-done");

    await save({ progress: {}, hidden, periods: {}, custom: [], seq: 1 });
    await expect(dailies.locator('[data-widget-empty="widget.dailies"]')).toContainText(
      "No daily or weekly tasks tracked.",
    );
    await shoot(page, "dashboard-none-tracked");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the timer card warns when the timer file was recovered or is locked", async () => {
  test.setTimeout(180_000);
  const soon = Date.now() + 2 * HOUR;
  // A file without its schema version is read, then copied aside: "recovered".
  const harness = await launchElectronTestHarness("wfh-dash-timers-store-", {
    userDataFiles: {
      "custom-timers.json": { timers: [intervalTimer("rec1", "Loid Voca", true, soon)] },
    },
  });
  try {
    const { page, app } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(1);
    await expect(timers.locator('[data-widget-store="recovered"]')).toContainText(
      "could not be fully read",
    );
    await shoot(page, "dashboard-timers-recovered");

    // The same state with nothing to list says so instead of "No timers yet".
    await evaluateInMain(
      app,
      ({ ipcMain }, channel) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => ({ timers: [], store: "locked" }));
      },
      CUSTOM_TIMERS_GET,
    );
    await page.reload();
    await openDashboard(page);
    const locked = page.locator('[data-widget="widget.customTimers"] [data-widget-store="locked"]');
    await expect(locked).toContainText("could not be read or backed up");
    await expect(locked).toHaveClass(/\btext-warning\b/);
    await expect(page.locator('[data-widget-empty="widget.customTimers"]')).toHaveCount(0);
    await shoot(page, "dashboard-timers-locked");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the timer card warns when custom timer notifications go nowhere", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-dash-timers-muted-", {
    userDataFiles: {
      "custom-timers.json": {
        schemaVersion: 1,
        timers: [intervalTimer("mute1", "Loid Voca", true, Date.now() + 2 * HOUR)],
      },
    },
  });
  try {
    const { page } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(1);
    await expect(timers.locator("[data-widget-muted]")).toHaveCount(0);

    await page.evaluate(() =>
      window.api.setNotificationSourceChannels("customTimers", { native: false, webhook: false }),
    );
    await page.reload();
    await openDashboard(page);
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(1);
    await expect(timers.locator("[data-widget-muted]")).toContainText(
      "Custom timer notifications are turned off",
    );
    await shoot(page, "dashboard-timers-muted");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("today's standing says when the syndicate list fails to load and retries", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-standing-retry-", {
    inventory: {
      PlayerLevel: 15,
      DailyAffiliation: 20_000,
      Affiliations: [{ Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 }],
      Suits: [],
    },
  });
  try {
    const { page, app } = harness;
    await setLayoutViewport(page, 1440, 1000);
    // The real handler stays behind the wrapper, so a retry can reach it.
    await evaluateInMain(
      app,
      ({ ipcMain }, channel) => {
        const scope = globalThis as unknown as { wikiFails: boolean };
        const handlers = (
          ipcMain as unknown as {
            _invokeHandlers: Map<string, (...args: unknown[]) => unknown>;
          }
        )._invokeHandlers;
        const original = handlers.get(channel);
        if (!original) throw new Error(`no handler for ${channel}`);
        scope.wikiFails = true;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (...args) => {
          if (scope.wikiFails) throw new Error("offline");
          return original(...args);
        });
      },
      DB_GET_SYNDICATE_WIKI,
    );
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    const failed = page.locator('[data-standing-today="error"]');
    await expect(failed).toContainText("Couldn’t load syndicates.");
    await expect(page.locator("[data-standing-row]")).toHaveCount(0);
    const section = page.locator(".dailies-section").filter({ has: failed });
    await section.screenshot({
      path: test.info().outputPath("standing-load-error.png"),
      animations: "disabled",
    });

    await evaluateInMain(app, () => {
      (globalThis as unknown as { wikiFails: boolean }).wikiFails = false;
    });
    await failed.getByRole("button", { name: "Retry" }).click();
    await expect(failed).toHaveCount(0);
    await expect(page.locator("[data-standing-row]").first()).toContainText("cap used");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("a syndicate-name search finds the standing task while the Daily section is collapsed", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-standing-search-collapsed-", {
    storage: { "world-collapsed-sections": JSON.stringify({ "dailies-daily": true }) },
    inventory: {
      PlayerLevel: 15,
      DailyAffiliation: 20_000,
      Affiliations: [{ Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 }],
      Suits: [],
    },
  });
  try {
    const { page } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    const dailySection = page
      .locator(".dailies-section")
      .filter({ has: page.locator(".world-section-title", { hasText: /^Daily$/ }) });
    await expect(dailySection).toHaveCount(1);
    // Collapsed, so the standing strip that used to load the list is not mounted.
    await expect(page.locator('[data-task="syndicateStanding"]')).toHaveCount(0);
    await expect(page.locator("[data-standing-today]")).toHaveCount(0);

    // Steel Meridian is only named inside the standing task's strip.
    await page.locator("[data-tracker-search]").fill("Steel Meridian");
    await expect(dailySection).toHaveCount(1);
    await dailySection.locator(".world-section-toggle").click();
    await expect(page.locator('[data-task="syndicateStanding"]')).toHaveCount(1);
    await expect(page.locator('[data-standing-row="aligned"]')).toContainText(
      "3,500 / 23,500 cap used",
    );

    await page.locator("[data-tracker-search]").fill("Perrin Sequence");
    await expect(dailySection).toHaveCount(0);
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the standing note says the daily cap used when the inventory predates the reset", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-standing-stale-", {
    inventory: INVENTORY,
  });
  try {
    const { page, helperDir } = harness;
    await setLayoutViewport(page, 1440, 1000);
    // A changed file whose mtime is old reads as synced before today's reset.
    writeHarnessInventory(harness, { ...INVENTORY, MiscItems: [] });
    const old = new Date(Date.now() - 3 * 24 * HOUR);
    fs.utimesSync(path.join(helperDir, "inventory.json"), old, old);
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    const standing = page.locator("[data-standing-today]");
    await expect(standing).toContainText("any daily cap used since then is not counted yet");
    await expect(standing.locator('[data-standing-row="aligned"]')).toContainText(
      "0 / 23,500 cap used",
    );
    await page
      .locator(".dailies-section")
      .filter({ has: standing })
      .screenshot({
        path: test.info().outputPath("standing-stale.png"),
        animations: "disabled",
      });
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the timer card reads the file state again once a broadcast shows reads work", async () => {
  test.setTimeout(180_000);
  const soon = Date.now() + 2 * HOUR;
  const harness = await launchElectronTestHarness("wfh-dash-timers-reread-", {
    userDataFiles: {
      "custom-timers.json": { timers: [intervalTimer("rec1", "Loid Voca", true, soon)] },
    },
  });
  try {
    const { page, app } = harness;
    await setLayoutViewport(page, 1440, 1000);
    // The first read fails; later ones report a recovered file, as the real
    // handler would for this seed.
    await evaluateInMain(
      app,
      ({ ipcMain }, args) => {
        const scope = globalThis as unknown as { timerReads: number };
        scope.timerReads = 0;
        ipcMain.removeHandler(args.channel);
        ipcMain.handle(args.channel, () => {
          scope.timerReads += 1;
          if (scope.timerReads === 1) throw new Error("busy");
          return { timers: [args.timer], store: "recovered" };
        });
      },
      { channel: CUSTOM_TIMERS_GET, timer: intervalTimer("rec1", "Loid Voca", true, soon) },
    );
    await page.reload();
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator('[data-widget-error="widget.customTimers"]')).toBeVisible();
    await expect(timers.locator("[data-widget-store]")).toHaveCount(0);

    await evaluateInMain(
      app,
      ({ BrowserWindow }, args) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(args.channel, [args.timer]);
        }
      },
      { channel: CUSTOM_TIMERS_UPDATED, timer: intervalTimer("rec1", "Loid Voca", true, soon) },
    );
    await expect(timers.locator('[data-widget-store="recovered"]')).toContainText(
      "could not be fully read",
    );
    await expect(timers.locator('[data-widget-error="widget.customTimers"]')).toHaveCount(0);
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(1);
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test("the dailies card shows a pending sortie's own expiry", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-dash-dailies-sortie-");
  try {
    const { page, app } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await evaluateInMain(
      app,
      ({ app: electronApp, ipcMain }, channel) => {
        const moduleApi = process.getBuiltinModule("module") as typeof import("node:module");
        const load = moduleApi.createRequire(`${electronApp.getAppPath()}/.electron-build/main.js`);
        const parser = load("./services/worldStateParser.js") as {
          parseRaw: (raw: WorldStateRaw) => WorldState;
        };
        const world = parser.parseRaw({
          Sorties: [
            {
              _id: { $oid: "sortie-expiry-fixture" },
              Activation: { $date: { $numberLong: String(Date.now() - 60_000) } },
              // Ends well before the next midnight UTC reset unless that is near.
              Expiry: { $date: { $numberLong: String(Date.now() + 90 * 60_000) } },
              Boss: "SORTIE_BOSS_ALAD_V",
              Variants: [
                {
                  node: "SolNode25",
                  missionType: "MT_RESCUE",
                  modifierType: "SORTIE_MODIFIER_LOW_ENERGY",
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
    await page.reload();
    await openDashboard(page);
    const dailies = page.locator('[data-widget="widget.dailies"]');
    const expiry = dailies.locator('[data-dailies-pending-expiry="sortie"]');
    await expect(expiry).toHaveText(/\d/);
    const reset = dailies.locator('[data-dailies-reset="daily"]');
    await expect(reset).toContainText("Resets in");
    expect(await expiry.innerText()).not.toBe(
      (await reset.innerText()).replace("Resets in ", "").trim(),
    );
    // Tasks that end with the group's reset carry no countdown of their own.
    await expect(dailies.locator('[data-dailies-pending-expiry="dailyFocus"]')).toHaveCount(0);
    await shoot(page, "dashboard-sortie-expiry");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test.describe("Dashboard dailies and timer cards", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;
  const now = Date.now();

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-dash-dailies-", {
      userDataFiles: {
        "custom-timers.json": {
          schemaVersion: 1,
          timers: [
            intervalTimer("seedlate", "Loid Voca", true, now + 5 * HOUR),
            intervalTimer("seedoff", "Yonta plumes", false, now + HOUR),
            intervalTimer("seedsoon", "Forma", true, now + 2 * HOUR),
          ],
        },
      },
      // MR 15 caps every pool at 23,500.
      inventory: {
        PlayerLevel: 15,
        DailyAffiliation: 20_000,
        DailyAffiliationCetus: 500,
        Affiliations: [
          { Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 },
          { Tag: "RedVeilSyndicate", Standing: 1000, Title: 1 },
          { Tag: "CetusSyndicate", Standing: 1000, Title: 1 },
        ],
        Suits: [],
      },
    });
    page = harness.page;
    await setLayoutViewport(page, 1440, 1000);
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("lists switched-on timers soonest first and what is left to do", async () => {
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    const rows = timers.locator("[data-widget-timer]");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Forma");
    await expect(rows.nth(1)).toContainText("Loid Voca");
    await expect(rows.nth(0).locator("[data-widget-timer-countdown]")).not.toBeEmpty();
    await expect(timers.locator("[data-widget-status]")).toHaveText("1 switched off");

    const dailies = page.locator('[data-widget="widget.dailies"]');
    await expect(dailies.locator('[data-dailies-group="daily"]')).toContainText(/\d+\/\d+/);
    await expect(dailies.locator('[data-dailies-pending="syndicateStanding"]')).toBeVisible();
    await expect(dailies.locator("[data-dailies-pending]")).toHaveCount(5);
    await expect(dailies.locator("[data-widget-more]")).toBeVisible();
    await shoot(page, "dashboard-some");
    await page.screenshot({
      path: test.info().outputPath("dashboard-full.png"),
      animations: "disabled",
    });
  });

  test("opens the Dailies/Weeklies page, which shows today's standing per syndicate", async () => {
    await openDashboard(page);
    await page.locator('[data-widget-open="widget.customTimers"]').click();
    await expect(page.locator("#content")).toHaveAttribute("data-view", "world");
    await expect(page.locator("[data-custom-timers]")).toBeVisible();

    const standing = page.locator("[data-standing-today]");
    await expect(standing.locator('[data-standing-row="aligned"]')).toContainText(
      "3,500 / 23,500 cap used",
    );
    for (const name of ["Steel Meridian", "Red Veil"]) {
      await expect(standing.locator('[data-standing-row="aligned"]')).toContainText(name);
    }
    await expect(standing.locator('[data-standing-row="CetusSyndicate"]')).toContainText(
      "23,000 / 23,500 cap used",
    );
    const section = page
      .locator(".dailies-section")
      .filter({ has: page.locator("[data-standing-today]") });
    await section.screenshot({
      path: test.info().outputPath("dailies-standing-today.png"),
      animations: "disabled",
    });
  });

  test("searching a syndicate name finds the standing task that lists it", async () => {
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    const search = page.locator("[data-tracker-search]");
    const standing = page.locator('[data-task="syndicateStanding"]');
    await expect(standing).toHaveCount(1);

    // A member of the shared pool is only named inside the standing strip.
    await search.fill("Steel Meridian");
    await expect(standing).toHaveCount(1);
    // So is an independent syndicate.
    await search.fill("Ostron");
    await expect(standing).toHaveCount(1);
    // A syndicate the player has no standing with is not listed there.
    await search.fill("Perrin Sequence");
    await expect(standing).toHaveCount(0);
    await search.fill("");
  });

  test("caps a long timer list at the row limit with a footer", async () => {
    await page.evaluate(async (start) => {
      for (let index = 0; index < 9; index += 1) {
        await window.api.saveCustomTimer({
          name: `Extra timer ${index + 1}`,
          notes: "",
          enabled: true,
          schedule: { kind: "interval", hours: 24, anchorMs: start + (index + 3) * 3_600_000 },
        });
      }
    }, now);
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(5);
    await expect(timers.locator("[data-widget-more]")).toHaveText("+6 more");
    await shoot(page, "dashboard-many");
  });
});
