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
  bountyWorld: WorldState;
}

function buildWorld(now: number): WorldState {
  const expiry = new Date(now + 90 * 60_000).toISOString();
  return {
    bounties: [
      {
        syndicate: "The Hex",
        syndicateKey: "HexSyndicate",
        expiry,
        jobs: [
          {
            type: "Exterminate",
            challenge: "/Lotus/Types/Challenges/Vania/VaniaDestroyPropsEasy",
            challengeDesc: "Destroy 2 Scaldra Efervon Containers",
            enemyLevels: [65, 70],
            tierIndex: 0,
            standingStages: [1000],
          },
          {
            type: "Survival",
            challenge: "/Lotus/Types/Challenges/Vania/VaniaSafeCracker",
            challengeDesc: "Crack 3 safes before completing the mission",
            challengeName: "Shell Cracker",
            enemyLevels: [105, 110],
            tierIndex: 4,
            standingStages: [5000],
          },
        ],
      },
      {
        syndicate: "Ostrons",
        syndicateKey: "CetusSyndicate",
        expiry,
        jobs: [
          {
            type: "Capture Bounty",
            jobType: "/Lotus/Types/Gameplay/Eidolon/Jobs/CaptureBountyCapOne",
            enemyLevels: [5, 15],
            standingStages: [100, 100, 100],
          },
        ],
      },
    ],
  };
}

test("a bounty's bell watches it, marks it on the board and lists it in Settings", async () => {
  test.setTimeout(180_000);
  const world = buildWorld(Date.now());
  let harness: ElectronTestHarness | undefined;
  const errors: string[] = [];
  try {
    harness = await launchElectronTestHarness("wfh-world-bounty-alerts-", {
      inventory: { Suits: [] },
      storage: { "world-tab": "world", wf_settings_category: "notifications" },
      onPage: async (page) => {
        page.on("pageerror", (error) => errors.push(error.message));
      },
    });
    const { page, app } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, fixture) => {
        const scope = globalThis as unknown as FixtureMain;
        scope.bountyWorld = fixture.world;
        ipcMain.removeHandler(fixture.channel);
        ipcMain.handle(fixture.channel, () => scope.bountyWorld);
      },
      { world, channel: DB_GET_WORLD_STATE },
    );
    await setLayoutViewport(page, 1440, 1100);
    await openView(page, "world");

    const section = page.locator(".world-section").filter({ hasText: "Bounties" }).first();
    await expect(section.locator("[data-bounty-alert-hint]")).toBeVisible();
    const hexHeader = section.getByRole("button", { name: /The Hex/ }).first();
    const rows = section.locator("[data-bounty-row]");
    const openHex = async () => {
      if ((await hexHeader.getAttribute("aria-expanded")) !== "true") await hexHeader.click();
      await expect(hexHeader).toHaveAttribute("aria-expanded", "true");
    };
    await openHex();
    await expect(rows.filter({ hasText: "Crack 3 safes" })).toHaveCount(1);
    const safeRow = rows.filter({ hasText: "Crack 3 safes" });
    const bell = safeRow.locator("[data-bounty-bell]");
    await expect(bell).toHaveAttribute("aria-pressed", "false");
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    // The bell does not also open the row's rewards.
    await expect(safeRow.getByRole("button", { expanded: false })).toHaveCount(1);
    await expect(safeRow).toHaveClass(/bounty-row-watched/);
    await expect(section.locator("[data-bounty-alert-hint]")).toHaveCount(0);
    const badge = section.locator("[data-bounty-watched-badge]");
    await expect(badge).toHaveText("1 watched");
    await section.screenshot({
      path: test.info().outputPath("bounties-watched.png"),
      animations: "disabled",
    });

    // Collapsed, the board still says a watched bounty is up.
    await hexHeader.click();
    await expect(hexHeader).toHaveAttribute("aria-expanded", "false");
    await expect(rows.filter({ hasText: "Crack 3 safes" })).toHaveCount(0);
    await expect(badge).toBeVisible();

    // Desktop delivery for World state switched off: the card says where alerts go.
    await page.evaluate(() =>
      window.api.setNotificationSourceChannels("worldState", { native: false, webhook: false }),
    );
    await openView(page, "settings");
    const list = page.locator("[data-bounty-alerts]");
    await expect(list.locator("[data-bounty-alerts-muted]")).toContainText(
      "bounty alerts will not show",
    );
    await list.screenshot({
      path: test.info().outputPath("settings-bounty-alerts-muted.png"),
      animations: "disabled",
    });
    await page.evaluate(() =>
      window.api.setNotificationSourceChannels("worldState", { native: true, webhook: false }),
    );
    await openView(page, "world");
    await openView(page, "settings");
    await expect(list.locator("[data-bounty-alerts-muted]")).toHaveCount(0);
    await expect(list).toContainText("The Hex");
    await expect(list).toContainText("Survival");
    await expect(list).toContainText("Crack 3 safes");
    await expect(list.locator("[data-bounty-challenge-name]")).toHaveText("Shell Cracker");
    await list.screenshot({
      path: test.info().outputPath("settings-bounty-alerts.png"),
      animations: "disabled",
    });
    await list.getByRole("button", { name: "Stop watching this bounty" }).click();
    await expect(list).toContainText("No watched bounties yet.");

    // Narrow popout at 150% text: the bell stays on screen beside a long row.
    await openView(page, "world");
    await setFontScale(page, 1.5);
    await setLayoutViewport(page, 360, 900);
    await openView(page, "world");
    await openHex();
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    for (const box of await section
      .locator("[data-bounty-bell]")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    const header = await hexHeader.evaluate((el) => ({
      right: el.getBoundingClientRect().right,
      overflow: el.scrollWidth - el.clientWidth,
    }));
    expect(header.right).toBeLessThanOrEqual(width);
    expect(header.overflow).toBeLessThanOrEqual(1);
    await section.screenshot({
      path: test.info().outputPath("bounties-narrow-150.png"),
      animations: "disabled",
    });

    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});

function buildFornaxWorld(now: number): WorldState {
  const expiry = new Date(now + 90 * 60_000).toISOString();
  const job = (
    type: string,
    node: string,
    challenge: string,
    challengeDesc: string,
    tierIndex: number,
  ) => ({
    type,
    node,
    challenge: `/Lotus/Types/Challenges/Tau/${challenge}`,
    challengeDesc,
    enemyLevels: [55 + tierIndex * 10, 60 + tierIndex * 10] as [number, number],
    tierIndex,
    standingStages: [],
  });
  return {
    bounties: [
      {
        syndicate: "Fornax Junkyard",
        syndicateKey: "TauFornaxJunkyard",
        expiry,
        predicted: true,
        jobs: [
          job(
            "Spy",
            "TauNode123",
            "TauCasinoUseSlotMachineEasyChallenge",
            "Casino Use Slot Machine",
            0,
          ),
          job(
            "Racket",
            "TauNode121",
            "TauKillBlackRainEnemiesChallenge",
            "Kill Black Rain Enemies",
            1,
          ),
          job("Void Cascade", "TauNode105", "TauKillEximusHardChallenge", "Kill Eximus", 2),
          job(
            "Assassination",
            "TauNode103",
            "TauKillWithSlotMachineWeaponVeryHardChallenge",
            "Kill With Slot Machine Weapon",
            3,
          ),
        ],
      },
      {
        syndicate: "Fornax Docks",
        syndicateKey: "TauFornaxDocks",
        expiry,
        jobs: [job("Spy", "TauNode122", "TauKillEximusChallenge", "Kill Eximus", 1)],
      },
    ],
  };
}

test("the Junkyard board says it is predicted and can be watched", async () => {
  test.setTimeout(180_000);
  const world = buildFornaxWorld(Date.now());
  let harness: ElectronTestHarness | undefined;
  const errors: string[] = [];
  try {
    harness = await launchElectronTestHarness("wfh-world-bounty-fornax-", {
      inventory: { Suits: [] },
      storage: { "world-tab": "world", wf_settings_category: "notifications" },
      onPage: async (page) => {
        page.on("pageerror", (error) => errors.push(error.message));
      },
    });
    const { page, app } = harness;
    await evaluateInMain(
      app,
      ({ ipcMain }, fixture) => {
        const scope = globalThis as unknown as FixtureMain;
        scope.bountyWorld = fixture.world;
        ipcMain.removeHandler(fixture.channel);
        ipcMain.handle(fixture.channel, () => scope.bountyWorld);
      },
      { world, channel: DB_GET_WORLD_STATE },
    );
    await setLayoutViewport(page, 1440, 1100);
    await openView(page, "world");

    const section = page.locator(".world-section").filter({ hasText: "Bounties" }).first();
    const header = section.getByRole("button", { name: /Fornax Junkyard/ }).first();
    const predicted = header.locator("[data-bounty-predicted]");
    await expect(predicted).toContainText("Predicted");
    // Docks matched the game, so its board carries no badge.
    const docksHeader = section.getByRole("button", { name: /Fornax Docks/ }).first();
    await expect(docksHeader).toBeVisible();
    await expect(docksHeader.locator("[data-bounty-predicted]")).toHaveCount(0);
    await expect(predicted).toHaveAttribute("title", /not been confirmed in game/);
    if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
    // The Docks board is open too, so count only the Junkyard rows.
    const rows = header.locator("xpath=..").locator("[data-bounty-row]");
    await expect(rows).toHaveCount(4);
    // The row names the mission the node runs, not the raw node id.
    const eximus = rows.filter({ hasText: "Kill Eximus" });
    await expect(eximus).toContainText("Void Cascade");
    await expect(eximus).not.toContainText("TauNode");
    await expect(eximus).toContainText("75-80");
    const bell = eximus.locator("[data-bounty-bell]");
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    await expect(section.locator("[data-bounty-watched-badge]")).toHaveText("1 watched");
    await section.screenshot({
      path: test.info().outputPath("bounties-fornax-predicted.png"),
      animations: "disabled",
    });

    await openView(page, "settings");
    const list = page.locator("[data-bounty-alerts]");
    await expect(list).toContainText("Fornax Junkyard");
    await expect(list).toContainText("Void Cascade");
    await expect(list).not.toContainText("TauNode");
    await expect(list).toContainText("Kill Eximus");
    await expect(list.locator("[data-bounty-predicted]")).toHaveAttribute(
      "title",
      /not been confirmed in game/,
    );
    await list.screenshot({
      path: test.info().outputPath("settings-bounty-alerts-fornax.png"),
      animations: "disabled",
    });

    // Narrow popout at 150% text: the badge wraps inside the header.
    await openView(page, "world");
    await setFontScale(page, 1.5);
    await setLayoutViewport(page, 360, 900);
    await openView(page, "world");
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    const box = await header.evaluate((el) => ({
      right: el.getBoundingClientRect().right,
      overflow: el.scrollWidth - el.clientWidth,
    }));
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.overflow).toBeLessThanOrEqual(1);
    const badgeBox = await predicted.evaluate(
      (el) => el.getBoundingClientRect().toJSON() as DOMRect,
    );
    expect(badgeBox.right).toBeLessThanOrEqual(width);

    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
