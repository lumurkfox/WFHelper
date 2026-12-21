import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  RIVEN_ROLL_RESULT,
  RIVEN_SIMILAR_LISTINGS,
  RIVEN_SIMILAR_UNAVAILABLE,
  RIVENS_SEARCH_AUCTIONS,
} from "../config/shared/ipcChannels";
import { PRESET_KEYS, THEME_PRESETS } from "../src/config/themePresets";
import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  type ElectronTestHarness,
} from "./electronTestHarness";

const UNAVAILABLE_TITLE = "warframe.market didn't send riven listings right now.";
const UNAVAILABLE_HINT =
  "Try again in a few minutes, or check this weapon's riven auctions on warframe.market.";
const CLEARANCE_EMPTY_TITLE =
  "warframe.market returned an empty list after a Cloudflare clearance check.";
const CLEARANCE_EMPTY_HINT =
  "WFM withholds riven auctions on the browser clearance path. Try again in a few minutes or check warframe.market directly.";
const EMPTY_TEXT = "No similar rivens found";
const MARKET_URL = "https://warframe.market/auctions/search?type=riven&weapon_url_name=akstiletto";

const GRADED_ID = "aaaaaaaaaaaaaaaaaaaaaaa1";
const RULE_ID = "seed-riven-rule";

// Screenshots are an opt-in side effect; the assertions always run.
const CAPTURE_DIR = process.env.WFH_CAPTURE_DIR;

function similarListing(id: string, isDirectSell: boolean) {
  return {
    id,
    seller: `Fixture Seller ${id.slice(-1)}`,
    sellerStatus: "ingame",
    platinum: isDirectSell ? 200 : 90,
    stats: [
      { urlName: "critical_damage", name: "Critical Damage", value: 110, positive: true },
      { urlName: "multishot", name: "Multishot", value: 80, positive: true },
      { urlName: "zoom", name: "Zoom", value: -30, positive: false },
    ],
    rerolls: 5,
    startingPrice: isDirectSell ? null : 90,
    buyoutPrice: isDirectSell ? 200 : null,
    isDirectSell,
  };
}

const LISTINGS = [
  similarListing("bbbbbbbbbbbbbbbbbbbbbbb1", true),
  similarListing("bbbbbbbbbbbbbbbbbbbbbbb2", true),
  similarListing("bbbbbbbbbbbbbbbbbbbbbbb3", false),
];

function attribute(urlName: string, label: string, value: number, positive: boolean) {
  return { urlName, label, value, positive };
}

const FIXTURE_ORDERS = {
  sell: [],
  buy: [],
  contracts: [
    {
      id: GRADED_ID,
      itemName: "akstiletto riven",
      itemId: null,
      itemUrlName: "akstiletto_riven_mod",
      weaponUrlName: "akstiletto",
      rivenSuffix: "visitox",
      itemThumb: null,
      platinum: 150,
      buyoutPlatinum: 150,
      startingPlatinum: null,
      quantity: 1,
      visible: true,
      modRank: 8,
      rerolls: 12,
      masteryLevel: 14,
      polarity: "madurai",
      minimalReputation: 0,
      isDirectSell: true,
      listedAt: null,
      updatedAt: null,
      note: null,
      stats: [
        attribute("critical_damage", "Critical Damage", 120.5, true),
        attribute("multishot", "Multishot", 88.2, true),
        attribute("zoom", "Zoom", -31.4, false),
      ],
      listingUrl: `https://warframe.market/auction/${GRADED_ID}`,
      sourceType: "riven",
    },
  ],
};

const SEEDED_RULES = {
  schema: 1,
  rules: [
    {
      id: RULE_ID,
      name: "Seeded Boar",
      kind: "riven",
      enabled: true,
      cooldownMinutes: 60,
      riven: {
        weaponUrlName: "boar",
        requirePositive: ["multishot"],
        excludeAttributes: [],
        statBounds: [],
        positiveCount: 2,
      },
    },
  ],
  bindings: { [RULE_ID]: { native: true } },
  ownedCounts: {},
};

type SimilarState = "listings" | "empty" | "unavailable";

async function capture(page: Page, name: string): Promise<void> {
  if (!CAPTURE_DIR) return;
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.mouse.move(0, 0);
  await page.screenshot({ animations: "disabled", path: path.join(CAPTURE_DIR, `${name}.png`) });
}

test.describe("riven views when warframe.market sends no listings", () => {
  test.setTimeout(300_000);
  test.describe.configure({ mode: "serial" });

  let harness: ElectronTestHarness;
  let fixtureDir: string;

  const serveSearch = (state: SimilarState) =>
    evaluateInMain(
      harness.app,
      ({ ipcMain }, payload) => {
        ipcMain.removeHandler(payload.channel);
        ipcMain.handle(payload.channel, () => {
          if (payload.state === "unavailable")
            return { status: "unavailable", marketUrl: payload.marketUrl };
          return { status: "ok", listings: payload.state === "listings" ? payload.listings : [] };
        });
      },
      { channel: RIVENS_SEARCH_AUCTIONS, state, listings: LISTINGS, marketUrl: MARKET_URL },
    );

  const callRivenOverlay = (fn: string, ...args: unknown[]) =>
    evaluateInMain(
      harness.app,
      ({ app: electronApp }, payload) => {
        const moduleApi = process.getBuiltinModule("module") as {
          createRequire: (filename: string) => (id: string) => Record<string, unknown>;
        };
        const load = moduleApi.createRequire(`${electronApp.getAppPath()}/.electron-build/main.js`);
        // No game is running, so the card scan must not answer for the injected roll.
        load("./ipc/overlay/rivenScan.js").scanInitialCard = () => new Promise(() => {});
        const target = load("./ipc/rivenOverlayIpc.js")[payload.fn];
        if (typeof target !== "function") throw new Error(`missing export ${payload.fn}`);
        target(...payload.args);
      },
      { fn, args },
    );

  const sendToPanels = (channel: string, payload?: unknown) =>
    evaluateInMain(
      harness.app,
      ({ BrowserWindow }, arg) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.webContents.getURL().includes("riven-overlay.html")) {
            win.webContents.send(arg.channel, arg.payload);
          }
        }
      },
      { channel, payload },
    );

  const leftPanel = async (): Promise<Page> => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const found = harness.app.windows().find((win) => win.url().includes("side=left"));
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("riven left panel never opened");
  };

  test.beforeAll(async () => {
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-riven-unavailable-fixture-"));
    const fixturePath = path.join(fixtureDir, "wfm-orders.json");
    fs.writeFileSync(fixturePath, JSON.stringify(FIXTURE_ORDERS));
    harness = await launchElectronTestHarness("wfh-riven-unavailable-e2e-", {
      env: { WFHELPER_WFM_FIXTURES: fixturePath },
      userDataFiles: {
        "market-alert-rules.json": SEEDED_RULES,
        // A fresh cache keeps startup from fetching /v1/snapshot (rate limited per IP).
        "snapshot-cache.json": {
          version: 1,
          generatedAt: Date.now(),
          prices: {},
          meta: {},
          orderSummaries: {},
        },
      },
      // Before the engine's first tick: every riven search answers "empty on the clearance path".
      onApp: (app) =>
        evaluateInMain(app, ({ app: electronApp }) => {
          const moduleApi = process.getBuiltinModule("module") as {
            createRequire: (filename: string) => (id: string) => Record<string, unknown>;
          };
          const load = moduleApi.createRequire(
            `${electronApp.getAppPath()}/.electron-build/main.js`,
          );
          load("./services/wfmClient.js").requestWithClearanceInfo = () =>
            Promise.resolve({ body: { data: { auctions: [] } }, viaClearance: true });
        }),
    });
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  });

  test("the app ships built-in themes to capture", () => {
    expect(PRESET_KEYS.length).toBeGreaterThan(1);
  });

  for (const themeKey of PRESET_KEYS) {
    test(`unavailable, empty and listings states in the ${themeKey} theme`, async () => {
      const page = harness.page;
      const preset = THEME_PRESETS[themeKey];
      await page.evaluate(
        (settings) => localStorage.setItem("wf_theme_settings", JSON.stringify(settings)),
        {
          version: 1,
          activePreset: themeKey,
          colors: preset.colors,
          fontSizes: preset.fontSizes,
          effects: preset.effects,
        },
      );
      await page.reload();
      await expect(page.locator("#sidebar")).toBeVisible({ timeout: 90_000 });
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue("--accent"),
          ),
        )
        .not.toBe("");

      // Riven details modal: Similar on WFM.
      await openView(page, "market");
      await page.locator('#content [data-tour-tab="rivens"]').click();
      const openModal = () => page.locator(`[data-contract-grade="${GRADED_ID}"]`).click();
      const unavailable = page.locator("[data-wfm-unavailable]");
      const frame = async () => {
        await page
          .locator("[data-similar-auctions-toggle], [data-wfm-unavailable]")
          .first()
          .waitFor();
        await page
          .locator("[data-similar-empty], [data-wfm-unavailable], [data-similar-listing]")
          .first()
          .scrollIntoViewIfNeeded();
      };

      await serveSearch("listings");
      await openModal();
      await expect(page.locator("[data-similar-listing]")).toHaveCount(3, { timeout: 20_000 });
      await expect(unavailable).toHaveCount(0);
      await frame();
      await capture(page, `modal-listings-${themeKey}`);
      await page.keyboard.press("Escape");

      await serveSearch("empty");
      await openModal();
      await expect(page.locator("[data-similar-empty]")).toHaveText(EMPTY_TEXT, {
        timeout: 20_000,
      });
      await expect(unavailable).toHaveCount(0);
      await expect(page.getByText(UNAVAILABLE_TITLE)).toHaveCount(0);
      await frame();
      await capture(page, `modal-empty-${themeKey}`);
      await page.keyboard.press("Escape");

      await serveSearch("unavailable");
      await openModal();
      await expect(unavailable).toBeVisible({ timeout: 20_000 });
      await expect(unavailable).toContainText(UNAVAILABLE_TITLE);
      await expect(unavailable).toContainText(UNAVAILABLE_HINT);
      await expect(
        unavailable.getByRole("button", { name: "Open on warframe.market" }),
      ).toBeVisible();
      await expect(page.locator("[data-similar-empty]")).toHaveCount(0);
      await expect(page.locator("[data-similar-listing]")).toHaveCount(0);
      await frame();
      await capture(page, `modal-unavailable-${themeKey}`);
      await page.keyboard.press("Escape");
      await expect(unavailable).toHaveCount(0);

      // Market alerts: the failed check line, then the failing test fire.
      await page.locator('#content [data-tour-tab="alerts"]').first().click();
      await expect(page.locator("[data-alert-card]")).toHaveCount(1, { timeout: 30_000 });
      const status = page.locator("[data-alert-engine-status]");
      await expect(status).toContainText(CLEARANCE_EMPTY_TITLE, { timeout: 30_000 });
      await expect(status).toContainText(CLEARANCE_EMPTY_HINT);
      await expect(status).not.toContainText("wfm-riven-unavailable");
      await capture(page, `alerts-failed-check-${themeKey}`);

      await page.getByRole("button", { name: "Test fire" }).click();
      const toast = page.getByText("Test failed:");
      await expect(toast).toBeVisible({ timeout: 30_000 });
      await expect(toast).toContainText(CLEARANCE_EMPTY_TITLE);
      await expect(toast).toContainText(CLEARANCE_EMPTY_HINT);
      await expect(toast).not.toContainText("wfm-riven-unavailable");
      await capture(page, `alerts-test-fire-toast-${themeKey}`);

      // In-game riven overlay: Similar on WFM.
      await serveSearch("listings");
      await callRivenOverlay("onRivenSessionOpen");
      await callRivenOverlay("setRivenInteractiveMode", true);
      try {
        const left = await leftPanel();
        await expect(left.locator("#weapon-name")).toHaveText("Riven", { timeout: 30_000 });
        const rolled = [
          { name: "Critical Damage", value: 120.5, positive: true },
          { name: "Multishot", value: 88.2, positive: true },
          { name: "Zoom", value: 31.4, positive: false },
        ];
        await sendToPanels(RIVEN_ROLL_RESULT, { rollCount: 1, left: rolled, right: rolled });
        const similar = left.locator("#similar-listings");
        const emptyLines = left.locator("#similar-list .listing-empty");

        await sendToPanels(RIVEN_SIMILAR_LISTINGS, LISTINGS);
        await expect(left.locator(".listing-card")).toHaveCount(3);
        await expect(emptyLines).toHaveCount(0);
        await capture(left, `overlay-listings-${themeKey}`);

        await sendToPanels(RIVEN_SIMILAR_LISTINGS, []);
        await expect(emptyLines).toHaveText([EMPTY_TEXT]);
        await expect(similar).not.toContainText(UNAVAILABLE_TITLE);
        await capture(left, `overlay-empty-${themeKey}`);

        await sendToPanels(RIVEN_SIMILAR_UNAVAILABLE);
        // One note (title plus hint as two lines), not two separate empty rows.
        await expect(emptyLines).toHaveCount(1);
        await expect(emptyLines).toContainText(UNAVAILABLE_TITLE);
        await expect(emptyLines.locator(".listing-empty-hint")).toHaveText(UNAVAILABLE_HINT);
        await expect(left.locator(".listing-card")).toHaveCount(0);
        await capture(left, `overlay-unavailable-${themeKey}`);
      } finally {
        await callRivenOverlay("onRivenSessionClose");
      }
    });
  }
});
