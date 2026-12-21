import { expect, test, type Locator } from "@playwright/test";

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

/** Rows whose label, stats group or bell touch each other, or spill out of the
 *  row, as "what: how". Checked on every visible row, so a wrapped row cannot
 *  hide behind a tidy one. */
async function bountyRowOverlaps(rows: Locator): Promise<{ checked: number; problems: string[] }> {
  return rows.evaluateAll((els) => {
    const tol = 1;
    const problems: string[] = [];
    let checked = 0;
    const touches = (a: DOMRect, b: DOMRect) =>
      a.left < b.right - tol &&
      b.left < a.right - tol &&
      a.top < b.bottom - tol &&
      b.top < a.bottom - tol;
    els.forEach((row, index) => {
      const box = row.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return;
      const button = row.querySelector("button:not([data-bounty-bell])");
      const named: Array<[string, Element | null | undefined]> = [
        ["label", button?.firstElementChild],
        ["stats", row.querySelector("[data-bounty-stats]")],
        ["bell", row.querySelector("[data-bounty-bell]")],
      ];
      const parts = named.flatMap(([name, el]) =>
        el ? [{ name, rect: el.getBoundingClientRect() }] : [],
      );
      if (parts.length !== 3) {
        problems.push(`row ${index}: missing a label, stats group or bell`);
        return;
      }
      checked++;
      for (const part of parts) {
        if (part.rect.left < box.left - tol || part.rect.right > box.right + tol) {
          problems.push(`row ${index}: ${part.name} leaves the row`);
        }
      }
      for (let a = 0; a < parts.length; a++) {
        for (let b = a + 1; b < parts.length; b++) {
          if (touches(parts[a]!.rect, parts[b]!.rect)) {
            problems.push(`row ${index}: ${parts[a]!.name} overlaps ${parts[b]!.name}`);
          }
        }
      }
      // Inside the stats group, standing, levels and the toggle keep apart too.
      const kids = Array.from(row.querySelector("[data-bounty-stats]")?.children ?? []).map((el) =>
        el.getBoundingClientRect(),
      );
      for (let a = 0; a < kids.length; a++) {
        for (let b = a + 1; b < kids.length; b++) {
          if (touches(kids[a]!, kids[b]!)) problems.push(`row ${index}: stats items overlap`);
        }
      }
    });
    return { checked, problems };
  });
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
    // Each row shows its standing (flag icon and amount) and its Steel Path levels next to the normal ones.
    await expect(safeRow.locator("[data-bounty-standing]")).toHaveAttribute(
      "title",
      "5,000 standing",
    );
    await expect(safeRow.locator("[data-bounty-standing] svg")).toBeVisible();
    await expect(safeRow.locator("[data-bounty-standing-amount]")).toHaveText("5,000");
    await expect(safeRow.locator("[data-bounty-levels]")).toHaveText("105-110");
    await expect(safeRow.locator("[data-bounty-sp-levels]")).toContainText("205-210");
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
    const narrow = await bountyRowOverlaps(section.locator("[data-bounty-row]"));
    expect(narrow.checked).toBeGreaterThanOrEqual(2);
    expect(narrow.problems).toEqual([]);

    // Two board columns at the lg breakpoint, still at 150% text.
    await setLayoutViewport(page, 1024, 900);
    await openView(page, "world");
    await openHex();
    const ostrons = section.getByRole("button", { name: /Ostrons/ }).first();
    if ((await ostrons.getAttribute("aria-expanded")) !== "true") await ostrons.click();
    await expect(ostrons).toHaveAttribute("aria-expanded", "true");
    const wide = await bountyRowOverlaps(section.locator("[data-bounty-row]"));
    expect(wide.checked).toBeGreaterThanOrEqual(3);
    expect(wide.problems).toEqual([]);
    await section.screenshot({
      path: test.info().outputPath("bounties-1024-150.png"),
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
    enemyLevels: [70 + tierIndex * 10, 75 + tierIndex * 10] as [number, number],
    tierIndex,
    standingStages: [1000 * (tierIndex + 1)],
  });
  return {
    bounties: [
      {
        syndicate: "Elder Rustgarden",
        syndicateKey: "TauFornaxJunkyard",
        expiry,
        predicted: true,
        jobs: [
          job(
            "Spy",
            "TauNode123",
            "TauCasinoUseSlotMachineEasyChallenge",
            "Spin Three-Eyed Jesters",
            0,
          ),
          job("Racket", "TauNode121", "TauRacketKillThievesChallenge", "Racket Kill Thieves", 1),
          job(
            "Void Cascade",
            "TauNode105",
            "TauCascadeBelowHalfHardChallenge",
            "Cascade Below Half",
            2,
          ),
          job(
            "Assassination",
            "TauNode103",
            "TauAssassinationFastCompleteVeryHardChallenge",
            "Complete the mission in time",
            3,
          ),
        ],
      },
      {
        syndicate: "Manifold 90-BF",
        syndicateKey: "TauFornaxDocks",
        expiry,
        jobs: [
          job(
            "Spy",
            "TauNode122",
            "TauSpyAvoidHackingWrongVaultChallenge",
            "Spy Avoid Hacking Wrong Vault",
            1,
          ),
        ],
      },
    ],
  };
}

test("the Elder Rustgarden board says it is predicted and can be watched", async () => {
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
    const header = section.getByRole("button", { name: /Elder Rustgarden/ }).first();
    const predicted = header.locator("[data-bounty-predicted]");
    await expect(predicted).toContainText("Predicted");
    // Manifold 90-BF matched the game, so its board carries no badge.
    const docksHeader = section.getByRole("button", { name: /Manifold 90-BF/ }).first();
    await expect(docksHeader).toBeVisible();
    await expect(docksHeader.locator("[data-bounty-predicted]")).toHaveCount(0);
    await expect(predicted).toHaveAttribute("title", /not been confirmed in game/);
    if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
    // The Manifold 90-BF board is open too, so count only the Elder Rustgarden rows.
    const rows = header.locator("xpath=..").locator("[data-bounty-row]");
    await expect(rows).toHaveCount(4);
    // The row names the mission the node runs, not the raw node id.
    const cascade = rows.filter({ hasText: "Cascade Below Half" });
    await expect(cascade).toHaveCount(1);
    await expect(cascade).toContainText("Void Cascade");
    await expect(cascade).not.toContainText("TauNode");
    await expect(cascade.locator("[data-bounty-levels]")).toHaveText("90-95");
    await expect(cascade.locator("[data-bounty-sp-levels]")).toContainText("190-195");
    await expect(cascade.locator("[data-bounty-standing]")).toHaveAttribute(
      "title",
      "3,000 standing",
    );
    const bell = cascade.locator("[data-bounty-bell]");
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    await expect(section.locator("[data-bounty-watched-badge]")).toHaveText("1 watched");
    await section.screenshot({
      path: test.info().outputPath("bounties-fornax-predicted.png"),
      animations: "disabled",
    });

    // A watch saved before 45.0.5 on a challenge the boards no longer roll.
    await page.evaluate(() =>
      window.api.setOverlaySettings({
        bountyAlertChange: {
          watch: true,
          syndicateKey: "TauFornaxDocks",
          jobKey: "challenge:TauKillEximus",
          missionType: "Spy",
          challengeDesc: "Kill Eximus",
        },
      }),
    );
    await openView(page, "settings");
    const list = page.locator("[data-bounty-alerts]");
    await expect(list).toContainText("Elder Rustgarden");
    await expect(list).toContainText("Void Cascade");
    await expect(list).not.toContainText("TauNode");
    await expect(list).toContainText("Cascade Below Half");
    await expect(list).not.toContainText("Kill Black Rain");
    const retired = list.locator("[data-bounty-retired]");
    await expect(retired).toHaveCount(1);
    await expect(retired).toHaveText(/No longer in the game/);
    await expect(retired).toHaveAttribute("title", /Update 45\.0\.5 removed this challenge/);
    await expect(list.locator("li").filter({ hasText: "Kill Eximus" })).toContainText(
      "No longer in the game",
    );
    await expect(list.locator("li").filter({ hasText: "Cascade Below Half" })).not.toContainText(
      "No longer in the game",
    );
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
    const narrow = await bountyRowOverlaps(rows);
    expect(narrow.checked).toBe(4);
    expect(narrow.problems).toEqual([]);

    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
