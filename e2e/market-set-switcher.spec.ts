import { expect, test, type Locator } from "@playwright/test";

import {
  closeElectronTestHarness,
  evaluateInMain,
  launchElectronTestHarness,
  openView,
  setFontScale,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";
import { patchWfmPublicFixture, readWfmPublicLog, stubWfmPublicGet } from "./wfmPublicStub";

const MEMBERS = [
  ["banshee_prime_set", "Banshee Prime Set", true, undefined],
  ["banshee_prime_blueprint", "Banshee Prime Blueprint", false, 1],
  ["banshee_prime_chassis_blueprint", "Banshee Prime Chassis Blueprint", false, 1],
  ["banshee_prime_neuroptics_blueprint", "Banshee Prime Neuroptics Blueprint", false, 1],
  ["banshee_prime_systems_blueprint", "Banshee Prime Systems Blueprint", false, 2],
] as const;

function book(user: string, platinum: number): unknown[] {
  return [{ type: "sell", platinum, quantity: 1, user: { ingameName: user, status: "ingame" } }];
}

/** Every chip sits inside the switcher's box, so nothing spills sideways. */
async function chipsFit(group: Locator): Promise<boolean> {
  return group.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll("[data-set-member]")).every((chip) => {
      const rect = chip.getBoundingClientRect();
      return rect.left >= box.left - 1 && rect.right <= box.right + 1;
    });
  });
}

// Never click Copy whisper or a seller name here: they reach the real clipboard
// and the default browser.
test("a set part switches to the set or another part with one click", async () => {
  test.setTimeout(180_000);
  let harness: ElectronTestHarness | undefined;
  try {
    harness = await launchElectronTestHarness("wfh-set-switcher-");
    const { app, page } = harness;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await stubWfmPublicGet(app, {
      orders: {
        banshee_prime_set: book("SetSeller", 60),
        banshee_prime_neuroptics_blueprint: book("NeuroSeller", 9),
        banshee_prime_systems_blueprint: book("SystemsSeller", 21),
      },
      item: { tradingTax: 2000 },
      set: {
        id: "banshee",
        items: MEMBERS.map(([slug, name, setRoot, quantityInSet]) => ({
          id: `${slug}-id`,
          slug,
          setRoot,
          ...(quantityInSet === undefined ? {} : { quantityInSet }),
          i18n: { en: { name } },
        })),
      },
    });
    await evaluateInMain(
      app,
      ({ ipcMain }, members) => {
        ipcMain.removeHandler("get-wfm-items");
        ipcMain.handle("get-wfm-items", () =>
          Object.fromEntries(
            [...members, ["forma_blueprint", "Forma Blueprint"] as const]
              // A stale catalog can lack a part the set still lists.
              .filter(([slug]) => slug !== "banshee_prime_chassis_blueprint")
              .map(([slug, name]) => [
                name.toLowerCase(),
                { url_name: slug, item_name: name, thumb: null },
              ]),
          ),
        );
      },
      MEMBERS,
    );
    await page.reload();
    await setLayoutViewport(page, 1280, 900);
    await openView(page, "market");
    await page.locator('[data-tour-tab="browse"]').click();
    const browse = page.locator('[data-tour="market-browse"]');
    const search = browse.locator('input[role="combobox"]');
    const switcher = browse.locator("[data-browse-set-switcher]");
    const chip = (slug: string) => switcher.locator(`[data-set-member="${slug}"]`);
    const sellers = browse.locator("tbody tr");

    await search.fill("banshee prime neuro");
    await search.press("Enter");
    await expect(browse.locator("h3")).toHaveText(/Banshee Prime Neuroptics Blueprint/i);
    await expect(sellers).toContainText(["NeuroSeller"]);
    await expect(switcher.locator("[data-set-member]")).toHaveCount(5);
    expect(
      await switcher
        .locator("[data-set-member]")
        .evaluateAll((els) => els.map((el) => el.textContent?.replace(/\s+/g, " ").trim())),
    ).toEqual([
      "Full set",
      "Blueprint",
      "Chassis Blueprint",
      "Neuroptics Blueprint",
      "Systems Blueprint ×2",
    ]);
    await expect(chip("banshee_prime_neuroptics_blueprint")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(chip("banshee_prime_systems_blueprint")).toHaveAttribute(
      "title",
      "Banshee Prime Systems Blueprint · 2 per set",
    );
    await page.screenshot({ path: "test-results/market-set-switcher-part.png" });

    await chip("banshee_prime_set").click();
    await expect(browse.locator("h3")).toHaveText(/Banshee Prime Set/i);
    await expect(sellers).toContainText(["SetSeller"]);
    await expect(chip("banshee_prime_set")).toHaveAttribute("aria-pressed", "true");
    await expect(chip("banshee_prime_neuroptics_blueprint")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(search).toHaveValue("Banshee Prime Set");

    // Keyboard works too: the chips are plain buttons in tab order.
    await chip("banshee_prime_systems_blueprint").focus();
    await page.keyboard.press("Enter");
    await expect(sellers).toContainText(["SystemsSeller"]);
    await expect(chip("banshee_prime_systems_blueprint")).toHaveAttribute("aria-pressed", "true");

    // A part the catalog lacks still opens, saves and reopens from the saved row.
    await chip("banshee_prime_chassis_blueprint").click();
    await expect(browse.locator("h3")).toHaveText(/Banshee Prime Chassis Blueprint/i);
    await browse.locator('button[title="Save this item"]').click();

    // An item in no set shows no switcher.
    await search.fill("forma");
    await search.press("Enter");
    await expect(browse.locator("h3")).toHaveText(/Forma Blueprint/i);
    await expect(switcher).toHaveCount(0);
    await browse
      .getByRole("button", { name: "Banshee Prime Chassis Blueprint", exact: true })
      .click();
    await expect(browse.locator("h3")).toHaveText(/Banshee Prime Chassis Blueprint/i);
    await expect(chip("banshee_prime_chassis_blueprint")).toHaveAttribute("aria-pressed", "true");

    // After a restart the set cache is empty; the saved name still reopens it.
    await page.reload();
    await openView(page, "market");
    await page.locator('[data-tour-tab="browse"]').click();
    await browse
      .getByRole("button", { name: "Banshee Prime Chassis Blueprint", exact: true })
      .click();
    await expect(browse.locator("h3")).toHaveText(/Banshee Prime Chassis Blueprint/i);
    await expect(chip("banshee_prime_chassis_blueprint")).toHaveAttribute("aria-pressed", "true");
    await search.fill("forma");
    await search.press("Enter");
    await expect(switcher).toHaveCount(0);

    // Leaving Browse while a saved part's set is still loading opens nothing later.
    await page.reload();
    await openView(page, "market");
    await page.locator('[data-tour-tab="browse"]').click();
    await patchWfmPublicFixture(app, { setHeld: true });
    await browse
      .getByRole("button", { name: "Banshee Prime Chassis Blueprint", exact: true })
      .click();
    await expect
      .poll(async () => (await readWfmPublicLog(app)).filter((entry) => entry.startsWith("set:")))
      .toContain("set:banshee_prime_chassis_blueprint");
    await page.locator('[data-tour-tab="sell"]').click();
    await expect(browse).toHaveCount(0);
    const before = (await readWfmPublicLog(app)).length;
    await patchWfmPublicFixture(app, { setHeld: false });
    await page.waitForTimeout(1_500);
    expect((await readWfmPublicLog(app)).slice(before)).not.toContain(
      "orders:banshee_prime_chassis_blueprint",
    );
    await page.locator('[data-tour-tab="browse"]').click();

    // Narrow window at 150% text: the chips wrap instead of spilling out.
    await setFontScale(page, 1.5);
    await setLayoutViewport(page, 360, 800);
    await openView(page, "market");
    await page.locator('[data-tour-tab="browse"]').click();
    await search.fill("banshee prime set");
    await search.press("Enter");
    await expect(switcher.locator("[data-set-member]")).toHaveCount(5);
    expect(await chipsFit(switcher)).toBe(true);
    await switcher.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/market-set-switcher-narrow.png" });
    await setFontScale(page, null);

    expect(errors).toEqual([]);
  } finally {
    await closeElectronTestHarness(harness);
  }
});
