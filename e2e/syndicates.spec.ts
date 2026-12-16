import { test, expect, type Locator, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  setWindowSize,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { createOfflineScenario } from "./offlineScenario";
import { rendererPriceCacheKey } from "../config/shared/wfmCacheKeys";
import { WFM_PRICE_BASIS } from "../config/shared/wfmStats";

const GALLIUM = "/Lotus/Types/Items/MiscItems/Gallium";
const FORMA = "/Lotus/Types/Items/MiscItems/Forma";
const LANZO = "/Lotus/Types/Restoratives/Consumable/SpearFishingSpear";

// Ostron sells these for standing. Prices differ so Platinum and Plat / standing
// disagree: the Bond costs twice the standing of an Exodia arcane.
const EXODIA = "/Lotus/Upgrades/CosmeticEnhancers/Offensive";
const MARKET = [
  {
    path: `${EXODIA}/ChannelKillEnergyRate`,
    slug: "exodia_brave",
    name: "Exodia Brave",
    plat: 120,
  },
  { path: `${EXODIA}/FinisherLifesteal`, slug: "exodia_might", name: "Exodia Might", plat: 80 },
  { path: `${EXODIA}/CritChannelingDamage`, slug: "exodia_valor", name: "Exodia Valor", plat: 45 },
  {
    path: "/Lotus/Types/Sentinels/SentinelPrecepts/VoidBond/MutualNourishment",
    slug: "restorative_bond",
    name: "Restorative Bond",
    plat: 150,
  },
];
const [BRAVE, MIGHT, VALOR, BOND] = MARKET.map((item) => item.path);
const BACKEND = "^https://api\\.wfhelper\\.com/v1";
const MAX_RANK: Record<string, number> = Object.fromEntries(
  MARKET.map(({ path }) => [path, path === BOND ? 3 : 5]),
);

/**
 * The catalog the renderer resolves Ostron's tradable offerings through, and the
 * offering icons (declared so the unexpected-request check can still catch a price call).
 */
const marketResponses = [
  { pattern: "^https://browse\\.wf/Lotus/Interface/", status: 404, body: {} },
  {
    pattern: `${BACKEND}/wfm-items(?:\\?|$)`,
    status: 200,
    body: {
      ok: true,
      items: MARKET.map(({ path, slug, name }) => ({
        slug,
        item_name: name,
        gameRef: path,
        maxRank: MAX_RANK[path],
        thumb: `items/images/en/thumbs/${slug}.0.128x128.png`,
      })),
    },
  },
];

/**
 * The startup price snapshot, which is the only price source the Offerings read.
 * Every item has a rank-0 price and a dearer max-rank one, so a value that shows
 * the max-rank price fails the assertions.
 */
function priceSnapshot(generatedAt: number) {
  const entry = (median: number) => ({
    status: "ok",
    median,
    timestamp: generatedAt,
    priceBasis: WFM_PRICE_BASIS,
  });
  return {
    version: 1,
    generatedAt,
    prices: Object.fromEntries(
      MARKET.flatMap(({ path, slug, plat }) => [
        [rendererPriceCacheKey(slug, 0), entry(plat)],
        [rendererPriceCacheKey(slug, MAX_RANK[path]), entry(plat * 10)],
      ]),
    ),
    meta: {},
    orderSummaries: {},
  };
}

async function selectSection(detail: Locator, key: "ranks" | "offerings" | "vendor") {
  await detail.locator(`[data-syndicate-section-tab="${key}"]`).click();
  const panel = detail.locator(`[data-syndicate-section="${key}"]`);
  await expect(panel).toBeVisible();
  return panel;
}

// Each test is self-contained: a failed test restarts the worker, which re-runs
// beforeAll with a fresh sandbox and empty localStorage.
test.describe("Syndicates", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let scenario: ReturnType<typeof createOfflineScenario>;
  let page: Page;

  test.beforeAll(async () => {
    scenario = createOfflineScenario("world-darvo", marketResponses);
    harness = await launchElectronTestHarness("wfh-syndicates-e2e-", {
      ...scenario,
      // The app runs on the scenario clock, so the snapshot is minutes old by that clock.
      userDataFiles: { "snapshot-cache.json": priceSnapshot(scenario.now - 60_000) },
      inventory: {
        PlayerLevel: 20,
        DailyAffiliationLibrary: 6000,
        LibraryAvailableDailyTaskInfo: {
          EnemyTypes: ["/Lotus/Types/Enemies/Infested/AiWeek/Quadrupeds/QuadrupedAvatar"],
          EnemyLocTag: "/Lotus/Language/Game/InfestedMeleeRunner",
          EnemyIcon: "/Lotus/Interface/Icons/Npcs/QuadrupedAvatar.png",
          ScansRequired: 2,
          RewardStoreItem: "/Lotus/StoreItems/Upgrades/Mods/FusionBundles/UncommonFusionBundle",
          RewardQuantity: 5,
          RewardStanding: 5000,
        },
        RegularCredits: 5000,
        DailyAffiliation: 2000,
        Affiliations: [
          // Rank 1 with one Gallium leaves both Forma and Gallium short at rank 3.
          { Tag: "LibrarySyndicate", Standing: 84000, Initiated: true },
          { Tag: "ArbitersSyndicate", Standing: 10000, Title: 1, Initiated: true },
          { Tag: "TauFornaxSyndicate", Standing: 28500, Title: 2 },
        ],
        MiscItems: [
          { ItemType: GALLIUM, ItemCount: 1 },
          { ItemType: LANZO, ItemCount: 1 },
        ],
        Suits: [],
      },
    });
    page = harness.page;
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness).finally(() => scenario.dispose());
  });

  // Offering values come from the startup snapshot alone: a price, orders or
  // statistics request would be undeclared, so it fails the test that caused it.
  test.afterEach(() => scenario.assertNoUnexpectedRequests());

  const view = () => page.locator("[data-syndicates-view]");
  const cards = () => view().locator("[data-syndicate-card]");
  const card = (tag: string) => view().locator(`[data-syndicate-card="${tag}"]`);
  const tab = (key: string) => view().locator(`[data-tour-tab="${key}"]`);
  const backButton = () => view().locator("[data-syndicate-back]");

  async function openDetail(tag: string) {
    await card(tag).getByRole("button").click();
    return view().locator(`[data-syndicate-detail="${tag}"]`);
  }

  async function openPlanner(tag = "ArbitersSyndicate") {
    const detail = await openDetail(tag);
    await selectSection(detail, "ranks");
    const planner = detail.locator(`[data-syndicate-planner="${tag}"]`);
    await expect(planner).toBeVisible();
    return { detail, planner };
  }

  async function openOstronOfferings() {
    await tab("openWorlds").click();
    return selectSection(await openDetail("CetusSyndicate"), "offerings");
  }

  async function reloadView() {
    await page.reload();
    await expect(page.locator("#sidebar")).toBeVisible({ timeout: 90_000 });
    await openView(page, "syndicates");
  }

  test.beforeEach(async () => {
    await openView(page, "syndicates");
    await expect(view()).toBeVisible({ timeout: 30_000 });
    // Reset the live stores as well as the persisted state without reloading Electron.
    const back = backButton();
    if (await back.isVisible()) await back.click();
    await tab("aligned").click({ timeout: 30_000 });
    const clear = view().getByRole("button", { name: "Clear all targets" });
    if (await clear.isVisible()) await clear.click();
  });

  test("Ostron starts on Overview and remembers the selected section across Back", async () => {
    await tab("openWorlds").click();
    const detail = await openDetail("CetusSyndicate");
    await expect(detail.locator('[data-syndicate-section="overview"]')).toBeVisible();
    await expect(detail.locator('[data-syndicate-section-tab="vendor"]')).toHaveCount(0);
    await selectSection(detail, "offerings");
    const ranks = await selectSection(detail, "ranks");
    await expect(ranks.locator("[data-syndicate-ladder]")).toBeVisible();
    await backButton().click();
    expect(await page.evaluate(() => sessionStorage.getItem("syndicates-section"))).toBe("ranks");
    await openDetail("CetusSyndicate");
    await expect(ranks).toBeVisible();
  });

  test("Ostron offerings support search, Clear, rank filters and Hide owned", async () => {
    const panel = await openOstronOfferings();
    const rows = panel.locator("[data-offering]");
    const spear = panel.locator(`[data-offering="${LANZO}"]`);
    await expect(spear.locator("[data-owned]")).toHaveText("Owned");
    const total = await rows.count();
    expect(total).toBeGreaterThan(1);
    const search = panel.locator("[data-offerings-search]");
    await search.fill("lanzo");
    await expect(rows).toHaveCount(1);
    await expect(spear).toContainText("Lanzo Fishing Spear");
    await search.fill("xyzzy-404");
    await expect(rows).toHaveCount(0);
    await expect(panel.locator("[data-offerings-empty]")).toContainText("No offerings match");
    await panel.locator("[data-offerings-clear]").click();
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(total);

    const groups = panel.locator("[data-offerings-group]");
    await expect(groups.nth(1)).toBeVisible();
    await panel.locator('[data-offerings-rank="1"]').click();
    await expect(groups).toHaveCount(1);
    await expect(groups).toHaveAttribute("data-offerings-group", "1");
    await panel.locator('[data-offerings-rank="all"]').click();
    await expect(spear).toBeVisible();
    await panel.locator("[data-offerings-hide-owned]").check();
    await expect(spear).toHaveCount(0);
    await expect(rows).toHaveCount(total - 1);
  });

  test("offerings show platinum and sort by it or by platinum per standing", async () => {
    const testInfo = test.info();
    await setWindowSize(harness, 1280, 900);
    const panel = await openOstronOfferings();
    const rows = panel.locator("[data-offering]");
    const total = await rows.count();
    const row = (path: string) => panel.locator(`[data-offering="${path}"]`);
    const order = () =>
      rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-offering")));
    const sort = (key: "rank" | "plat" | "platPerStanding") =>
      panel.locator(`[data-offerings-sort] [data-segment-value="${key}"]`);

    // The values come from the cached price snapshot, with no request for any price.
    await expect(row(BRAVE).locator("[data-offering-value]")).toContainText("120");
    await expect(row(BRAVE).locator("[data-offering-per-standing]")).toHaveText(
      "12.0p / 1k standing",
    );
    await expect(row(BOND).locator("[data-offering-per-standing]")).toHaveText(
      "7.5p / 1k standing",
    );
    // Not for sale on warframe.market, so no value at all.
    await expect(row(LANZO).locator("[data-offering-value]")).toHaveCount(0);
    await expect(sort("rank")).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator("[data-offerings-group]").nth(1)).toBeVisible();
    // The grouped layout lists each rank's items in export order; remember it.
    const ranked = await panel.locator("[data-offerings-group]").evaluateAll((groups) =>
      groups.flatMap((group) => {
        const raw = group.getAttribute("data-offerings-group");
        const rank = raw === "none" ? -1 : Number(raw);
        return Array.from(group.querySelectorAll("[data-offering]")).map((el) => ({
          path: el.getAttribute("data-offering") as string,
          rank,
        }));
      }),
    );
    expect(new Set(ranked.map((entry) => entry.rank)).size).toBeGreaterThan(2);

    await sort("plat").click();
    const sorted = panel.locator('[data-offerings-sorted="plat"]');
    await expect(sorted).toBeVisible();
    await expect(panel.locator("[data-offerings-group]")).toHaveCount(0);
    await expect(rows).toHaveCount(total);
    expect((await order()).slice(0, 4)).toEqual([BOND, BRAVE, MIGHT, VALOR]);
    // Unpriced items follow ordered by required rank (no rank first), then export order.
    const unpriced = ranked
      .map((entry, index) => ({ ...entry, index }))
      .filter((entry) => !MARKET.some((item) => item.path === entry.path))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.path);
    expect((await order()).slice(4)).toEqual(unpriced);
    // Rank is named on each row.
    const grouped = panel.locator("[data-offering-rank-required]");
    await expect(grouped.first()).toBeVisible();
    await expect(row(BRAVE)).toHaveAttribute("data-locked");
    await expect(row(BRAVE).locator("[data-offering-rank-required]")).toHaveText("Reach Rank 5");
    await expect(row(BRAVE)).toHaveClass(/opacity-70/);

    await sort("platPerStanding").click();
    await expect(panel.locator('[data-offerings-sorted="platPerStanding"]')).toBeVisible();
    expect((await order()).slice(0, 4)).toEqual([BRAVE, MIGHT, BOND, VALOR]);

    // Filters still apply to the flat list.
    await panel.locator('[data-offerings-type="arcanes"]').click();
    await expect(rows).toHaveCount(6);
    expect((await order()).slice(0, 3)).toEqual([BRAVE, MIGHT, VALOR]);
    await panel.locator('[data-offerings-type="all"]').click();
    await panel.locator("[data-offerings-search]").fill("bond");
    await expect(rows).toHaveCount(5);
    expect((await order())[0]).toBe(BOND);
    await panel.locator("[data-offerings-search]").fill("");
    await expect(rows).toHaveCount(total);

    // The choice survives a reload.
    expect(await page.evaluate(() => localStorage.getItem("syndicates-offering-sort"))).toBe(
      "platPerStanding",
    );
    await reloadView();
    // The open syndicate and section come back with the view.
    const reloaded = view().locator('[data-syndicate-section="offerings"]');
    await expect(reloaded).toBeVisible({ timeout: 30_000 });
    await expect(
      reloaded.locator('[data-offerings-sort] [data-segment-value="platPerStanding"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(reloaded.locator('[data-offerings-sorted="platPerStanding"]')).toBeVisible();
    await expect.poll(async () => (await order()).slice(0, 4)).toEqual([BRAVE, MIGHT, BOND, VALOR]);

    await reloaded.locator("[data-offerings-search]").scrollIntoViewIfNeeded();
    // Icons load lazily; wait for the ones on screen so the screenshot shows the real rows.
    await expect
      .poll(() =>
        reloaded
          .locator("[data-offering] img")
          .evaluateAll((els) =>
            els
              .filter((el) => el.getBoundingClientRect().top < window.innerHeight)
              .every((el) => (el as HTMLImageElement).complete),
          ),
      )
      .toBe(true);
    const shot = testInfo.outputPath("syndicate-offerings-sorted.png");
    await page.screenshot({ path: shot });
    await testInfo.attach("syndicate-offerings-sorted.png", {
      path: shot,
      contentType: "image/png",
    });

    await sort("rank").click();
    await expect(reloaded.locator("[data-offerings-sorted]")).toHaveCount(0);
    expect(await reloaded.locator("[data-offerings-group]").count()).toBeGreaterThan(1);
    await expect(rows).toHaveCount(total);
    await expect(reloaded.locator("[data-offering-rank-required]")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("syndicates-offering-sort"))).toBe(
      "rank",
    );
  });

  test("Escape closes the offering's item modal and keeps Ostron offerings open", async () => {
    const panel = await openOstronOfferings();
    const spear = panel.locator(`[data-offering="${LANZO}"]`);
    // A wiki fallback has a title and would open an external browser.
    await expect(spear).toContainText("Lanzo Fishing Spear");
    await expect(spear).not.toHaveAttribute("title");
    await spear.click();
    const modal = page.getByRole("dialog").locator(".detail-panel");
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("Lanzo Fishing Spear");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(spear).toBeVisible();
  });

  test("Holdfasts show a weekly countdown and untimed eight-hour commissions", async () => {
    await tab("openWorlds").click();
    const panel = await selectSection(await openDetail("ZarimanSyndicate"), "vendor");
    await expect(panel.locator("[data-syndicate-vendor] h3")).toHaveText("Archimedean Yonta");
    const weekly = panel.locator('[data-vendor-group="weeklyLimits"]');
    await expect(weekly.locator("[data-vendor-cadence]")).toHaveText(
      "Rotates weekly, Monday 00:00 UTC",
    );
    await expect(weekly.locator("[data-vendor-countdown]")).toHaveText("Next rotation in 12h 0m");
    const commissions = panel.locator('[data-vendor-group="commissions"]');
    await expect(commissions.locator("[data-vendor-cadence]")).toHaveText("Rotates every 8 hours");
    await expect(commissions.locator("[data-vendor-countdown]")).toHaveCount(0);
    await expect(commissions.locator("[data-vendor-untimed]")).toHaveText(
      "No countdown: the game does not publish when this cycle started.",
    );
    await expect(weekly.locator("[data-vendor-untimed]")).toHaveCount(0);
    await expect(panel.locator("[data-vendor-full-list]")).toHaveText(
      "This lists everything Archimedean Yonta can offer, not what is on sale today. The game does not publish current vendor stock, so check in game.",
    );
    await expect(panel.locator("[data-vendor-possible]")).toHaveText([
      "Possible stock",
      "Possible stock",
      "Possible stock",
    ]);
    await expect(panel).not.toContainText(/\blive\b/i);
  });

  test("Kahl's vendor Chipper has static possible stock", async () => {
    await tab("other").click();
    const panel = await selectSection(await openDetail("KahlSyndicate"), "vendor");
    await expect(panel.locator("[data-syndicate-vendor] h3")).toHaveText("Chipper");
    await expect(panel.locator("[data-vendor-cadence]")).toHaveText("Always available");
    await expect(panel.locator("[data-vendor-countdown]")).toHaveCount(0);
    await expect(panel.locator("[data-vendor-possible]")).toHaveText("Possible stock");
    await expect(panel.locator("[data-vendor-full-list]")).toHaveCount(0);
    await expect(panel).not.toContainText(/\blive\b/i);
  });

  test("Simaris explains the absence of ranks and offers no rank filters", async () => {
    await tab("other").click();
    const detail = await openDetail("LibrarySyndicate");
    const ranks = await selectSection(detail, "ranks");
    await expect(ranks.locator("[data-syndicate-rankless]")).toContainText("Simaris has no ranks");
    await expect(ranks.locator("[data-syndicate-ladder]")).toHaveCount(0);
    const offerings = await selectSection(detail, "offerings");
    await expect(offerings.locator("[data-offering]").first()).toBeVisible();
    await expect(offerings.locator("[data-offerings-rank]")).toHaveCount(0);
  });

  test("the sidebar opens the overview and the selected tab survives reload", async () => {
    await expect(tab("aligned")).toHaveText("Aligned (6)");
    await expect(tab("openWorlds")).toHaveText("Open worlds (12)");
    await expect(tab("other")).toHaveText("Other (4)");
    await expect(cards()).toHaveCount(6);
    await expect(card("ArbitersSyndicate")).toBeVisible();

    await tab("openWorlds").click();
    expect(await page.evaluate(() => localStorage.getItem("syndicates-tab"))).toBe("openWorlds");
    await reloadView();
    await expect(tab("openWorlds")).toHaveAttribute("data-active", { timeout: 30_000 });
    await expect(cards()).toHaveCount(12);
    await expect(card("CetusSyndicate")).toBeVisible();
  });

  test("search spans tabs and Clear restores the selected tab", async () => {
    const search = view().getByPlaceholder("Search syndicates");
    await search.fill("Ostron");
    await expect(card("CetusSyndicate")).toBeVisible();
    await expect(cards()).toHaveCount(1);
    await search.fill("xyzzy-404");
    const status = view().getByRole("status");
    await expect(status).toContainText("No syndicates match");
    await expect(status).toContainText("xyzzy-404");
    await expect(cards()).toHaveCount(0);
    await status.getByRole("button", { name: "Clear" }).click();
    await expect(search).toHaveValue("");
    await expect(tab("aligned")).toHaveAttribute("data-active");
    await expect(cards()).toHaveCount(6);
    await expect(card("ArbitersSyndicate")).toBeVisible();
  });

  test("Simaris shows standing, daily allowance and an unaccepted synthesis offer without a rank", async () => {
    await tab("other").click();
    const simaris = card("LibrarySyndicate");
    await expect(simaris).toContainText("84,000 / 125,000");
    await expect(simaris.locator("[data-syndicate-daily]")).toHaveText("6,000 left today");
    await expect(simaris.locator("[data-simaris-target]")).toContainText("Not accepted");
    await expect(simaris.locator("[data-syndicate-rank]")).toHaveCount(0);
    await expect(simaris).not.toContainText("Rank 0");

    const kahlHeading = card("KahlSyndicate").getByRole("heading", { level: 3 });
    await expect(kahlHeading).toHaveText("Kahl's Garrison");
    const kahlName = await kahlHeading.innerText();
    const detail = await openDetail("KahlSyndicate");
    await expect(detail.getByRole("heading", { level: 2 })).toHaveText(kahlName);
    await backButton().click();
  });

  test("Escape and Back return to the scrolled Open worlds tab", async () => {
    await setWindowSize(harness, 1024, 768);
    await tab("openWorlds").click();
    await expect(cards()).toHaveCount(12);
    const content = page.locator("#content");
    const scrollTop = await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    expect(scrollTop).toBeGreaterThan(0);
    const last = cards().last().getByRole("button");
    await last.click();
    const back = backButton();
    await expect(back).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tab("openWorlds")).toHaveAttribute("data-active");
    await expect(last).toBeFocused();
    await expect(content).toHaveJSProperty("scrollTop", scrollTop);
    await last.click();
    await back.click();
    await expect(tab("openWorlds")).toHaveAttribute("data-active");
    await expect(last).toBeFocused();
  });

  test("picking a target rank lists what is still missing", async () => {
    const { detail, planner } = await openPlanner();
    await expect(planner.locator("[data-item-tile-missing]")).toHaveCount(0);

    const reached = planner.locator('[data-syndicate-rank="1"][data-current]');
    await expect(reached.locator('[data-syndicate-paid="1"]')).toContainText("Paid:");
    await expect(reached.locator("[data-item-tile]")).toHaveCount(0);
    await expect(reached).not.toContainText(/\bhave /);
    await expect(
      planner.locator('[data-syndicate-rank="2"] [data-item-tile="credits"]'),
    ).toBeVisible();

    await planner.locator('[data-syndicate-goal="3"]').click();

    await expect(planner.locator('[data-syndicate-step="2"]')).toBeVisible();
    await expect(planner.locator('[data-syndicate-step="3"]')).toBeVisible();
    await expect(planner.locator("[data-item-tile-missing]").first()).toBeVisible();

    // Rank 2 costs credits plus one Forma, and each cost draws its own tile.
    const step2 = planner.locator('[data-syndicate-step="2"]');
    await expect(step2.locator('[data-item-tile="credits"]')).toBeVisible();
    await expect(step2.locator(`[data-item-tile="${FORMA}"]`)).toBeVisible();

    const totals = detail.locator("[data-syndicates-totals]");
    await expect(totals.locator("[data-syndicate-total-item]")).toHaveCount(2);
    await expect(totals.locator('[data-syndicate-pool="NORMAL"]')).toBeVisible();
  });

  test("the Fornax sacrifice shows Bits, not Credits, against the credit balance", async () => {
    await tab("openWorlds").click();
    const { detail, planner: fornax } = await openPlanner("TauFornaxSyndicate");
    await fornax.locator('[data-syndicate-goal="3"]').click();

    // Fornax names its credits Bits; the tile says so and reads the owned balance.
    const step3 = fornax.locator('[data-syndicate-step="3"]');
    const bits = step3.locator('[data-item-tile="bits"]');
    await expect(bits).toContainText("Bits");
    await expect(bits).toContainText("50K have 5,000");
    await expect(step3.locator('[data-item-tile="credits"]')).toHaveCount(0);

    const totals = detail.locator("[data-syndicates-totals]");
    await expect(totals.locator("[data-totals-includes-bits]")).toBeVisible();

    await fornax.locator('[data-syndicate-goal="3"]').click();
    await expect(fornax.locator("[data-syndicate-step]")).toHaveCount(0);
  });

  test("a cost tile that is a button opens the item detail modal", async () => {
    const { detail, planner } = await openPlanner();
    await planner.locator('[data-syndicate-goal="2"]').click();

    // Credits have nothing to open, so that tile stays a plain div.
    const step2 = planner.locator('[data-syndicate-step="2"]');
    await expect(step2.locator('div[data-item-tile="credits"]')).toBeVisible();

    const forma = step2.locator(`button[data-item-tile="${FORMA}"]`);
    await expect(forma).toBeVisible();
    await forma.click();

    await expect(page.locator('[role="dialog"] .detail-panel').first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator('[role="dialog"] .detail-panel')).toHaveCount(0);

    await expect(detail).toBeVisible();
    await expect(step2).toBeVisible();
    await planner.locator('[data-syndicate-goal="2"]').click();
    await expect(planner.locator("[data-syndicate-step]")).toHaveCount(0);
  });

  test("a goal survives a renderer reload and clears on demand", async () => {
    const { detail, planner } = await openPlanner();
    await planner.locator('[data-syndicate-goal="2"]').click();
    await expect(planner.locator('[data-syndicate-step="2"]')).toBeVisible();

    await reloadView();
    await expect(detail).toBeVisible({ timeout: 30_000 });
    await expect(planner.locator('[data-syndicate-step="2"]')).toBeVisible();

    await detail.getByRole("button", { name: "Clear all targets" }).click();
    await expect(planner.locator("[data-syndicate-step]")).toHaveCount(0);
  });
});

test("wiki mode omits standing, daily pools and offering ownership", async () => {
  test.setTimeout(180_000);
  const scenario = createOfflineScenario("world-darvo");
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-syndicates-wiki-", scenario);
    const { page } = harness;
    // The harness always seeds a file. Choose the setup wizard's no-inventory source.
    await page.evaluate(() => window.api.setInventorySource("none"));
    await openView(page, "syndicates");
    const view = page.locator("[data-syndicates-view]");
    await expect(view).toContainText("Load your inventory to see your ranks", { timeout: 30_000 });
    await view.locator('[data-tour-tab="openWorlds"]').click();
    const cards = view.locator("[data-syndicate-card]");
    await expect(cards).toHaveCount(12);
    await expect(view.locator('[data-syndicate-card="CetusSyndicate"]')).toContainText("5 ranks");
    await expect(cards.locator("[data-syndicate-daily], strong, .standing-track")).toHaveCount(0);
    await expect(cards.filter({ hasText: /[\d,]+\s*\/\s*[\d,]+/ })).toHaveCount(0);
    await expect(page.locator("[data-syndicates-empty]")).toHaveCount(0);
    await view.locator('[data-syndicate-card="CetusSyndicate"]').getByRole("button").click();
    const panel = await selectSection(
      view.locator('[data-syndicate-detail="CetusSyndicate"]'),
      "offerings",
    );
    await expect(panel.locator(`[data-offering="${LANZO}"]`)).toBeVisible();
    await expect(panel.locator("[data-owned], [data-offerings-hide-owned]")).toHaveCount(0);
  } finally {
    await closeElectronTestHarness(harness).finally(() => scenario.dispose());
  }
});
