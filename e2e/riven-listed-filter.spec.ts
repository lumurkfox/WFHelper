import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

const LISTED_ID = "aaaaaaaaaaaaaaaaaaaaaaa0";
const UNLISTED_ID = "aaaaaaaaaaaaaaaaaaaaaaa1";

function riven(id: string, buffs: Array<[string, number]>) {
  return {
    ItemId: { $oid: id },
    ItemType: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
    UpgradeFingerprint: JSON.stringify({
      compat: "/Lotus/Weapons/Tenno/Rifle/Rifle",
      lvl: 8,
      lvlReq: 9,
      pol: "AP_ATTACK",
      buffs: buffs.map(([Tag, Value]) => ({ Tag, Value })),
      curses: [],
    }),
  };
}

const inventory = {
  Suits: [],
  Upgrades: [
    riven(LISTED_ID, [
      ["WeaponCritChanceMod", 600_000_000],
      ["WeaponFireDamageMod", 700_000_000],
    ]),
    riven(UNLISTED_ID, [
      ["WeaponFireRateMod", 500_000_000],
      ["WeaponDamageAmountMod", 400_000_000],
    ]),
  ],
};

function writeFixture(file: string, contracts: unknown[], loggedIn = true): void {
  fs.writeFileSync(
    file,
    JSON.stringify({
      sell: [],
      buy: [],
      contracts,
      session: loggedIn
        ? { loggedIn: true, userName: "E2E Tester", platform: "pc" }
        : { loggedIn: false, userName: null, platform: "pc" },
    }),
  );
}

test("the rivens view filters by warframe.market listing state", async () => {
  test.setTimeout(180_000);
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-riven-listed-fixture-"));
  const fixturePath = path.join(fixtureDir, "wfm-orders.json");
  writeFixture(fixturePath, [], false);
  let harness: ElectronTestHarness | undefined;
  const errors: string[] = [];
  try {
    harness = await launchElectronTestHarness("wfh-riven-listed-", {
      inventory,
      env: { WFHELPER_WFM_FIXTURES: fixturePath },
      onPage: (page) => {
        page.on("pageerror", (error) => errors.push(error.message));
      },
    });
    const { page } = harness;
    await setLayoutViewport(page, 1440, 900);
    await openView(page, "rivens");
    const cards = page.locator("[data-riven-card]");
    await expect(cards).toHaveCount(2);

    // Signed out: nothing can show as listed, so the filter stays off.
    const select = page.locator("[data-riven-listed-select]");
    await expect(select).toBeDisabled();
    await expect(page.locator("[data-riven-listed-filter]")).toHaveAttribute(
      "title",
      "Sign in on the Market tab to filter rivens by your warframe.market listings.",
    );

    // The auction carries the listed riven's weapon slug and name suffix, as WFM does.
    const decoded = await evaluateInMain(
      harness.app,
      ({ app }, fixture) => {
        const load = process
          .getBuiltinModule("module")
          .createRequire(`${app.getAppPath()}/.electron-build/main.js`);
        const decoder = load("./services/rivenFingerprint.js") as {
          decodeAllRivens: (inventory: unknown) => {
            unveiled: { itemId: string; weaponName: string; rivenName: string }[];
          };
        };
        return decoder.decodeAllRivens(fixture).unveiled;
      },
      inventory,
    );
    const target = decoded.find((entry) => entry.itemId === LISTED_ID);
    if (!target) throw new Error("listed fixture riven did not decode");
    const suffix = target.rivenName.slice(target.weaponName.length).trim().toLowerCase();
    const auctions = [
      {
        id: "cccccccccccccccccccccccc",
        itemName: `${target.weaponName} riven`,
        itemId: null,
        itemUrlName: null,
        weaponUrlName: target.weaponName.toLowerCase().replace(/\s+/g, "_"),
        rivenSuffix: suffix,
        itemThumb: null,
        platinum: 120,
        buyoutPlatinum: 120,
        startingPlatinum: null,
        quantity: 1,
        visible: true,
        modRank: 8,
        rerolls: null,
        masteryLevel: null,
        polarity: null,
        minimalReputation: 0,
        isDirectSell: true,
        listedAt: null,
        updatedAt: null,
        note: null,
        stats: [],
        listingUrl: "https://warframe.market/auction/cccccccccccccccccccccccc",
        sourceType: "riven",
      },
    ];
    writeFixture(fixturePath, auctions);
    await page.locator("[data-riven-listings-refresh]").click();
    await expect(page.locator(`[data-riven-card="${LISTED_ID}"] [data-riven-listed]`)).toHaveCount(
      1,
    );
    await expect(select).toBeEnabled();

    await select.selectOption("listed");
    await expect(cards).toHaveCount(1);
    await expect(page.locator(`[data-riven-card="${LISTED_ID}"]`)).toHaveCount(1);
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath("riven-listed-filter.png"),
    });

    await select.selectOption("unlisted");
    await expect(cards).toHaveCount(1);
    await expect(page.locator(`[data-riven-card="${UNLISTED_ID}"]`)).toHaveCount(1);

    // Losing the listings must not leave a filter showing that no longer applies,
    // yet the choice survives until they are back.
    writeFixture(fixturePath, auctions, false);
    await page.locator("[data-riven-listings-refresh]").click();
    await expect(select).toBeDisabled();
    await expect(select).toHaveValue("all");
    await expect(cards).toHaveCount(2);

    writeFixture(fixturePath, auctions);
    await page.locator("[data-riven-listings-refresh]").click();
    await expect(select).toBeEnabled();
    await expect(select).toHaveValue("unlisted");
    await expect(cards).toHaveCount(1);
    await expect(page.locator(`[data-riven-card="${UNLISTED_ID}"]`)).toHaveCount(1);

    await select.selectOption("all");
    await expect(cards).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    if (harness) await closeElectronTestHarness(harness);
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});
