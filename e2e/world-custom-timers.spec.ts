import fs from "node:fs";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

interface StoredTimer {
  id: string;
  name: string;
  notes: string;
  enabled: boolean;
  schedule: Record<string, unknown>;
}

test.describe("World custom timers", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-custom-timers-e2e-", {
      userDataFiles: {
        "custom-timers.json": {
          schemaVersion: 1,
          timers: [
            {
              id: "seeded01",
              name: "Loid Voca",
              notes: "Spend the Voca",
              enabled: true,
              schedule: { kind: "interval", hours: 8, anchorMs: Date.UTC(2026, 0, 1) },
            },
          ],
        },
      },
    });
    page = harness.page;
    await setLayoutViewport(page, 1440, 1000);
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  function stored(): StoredTimer[] {
    const file = path.join(harness.sandboxDir, "user-data", "custom-timers.json");
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { timers: StoredTimer[] }).timers;
  }

  async function openTimers(): Promise<void> {
    await openView(page, "world");
    await page.locator('[data-tour-tab="dailies"]').click();
    await expect(page.locator("[data-custom-timers]")).toBeVisible();
  }

  test("lists saved timers with their schedule and a countdown", async () => {
    await openTimers();
    const row = page.locator('[data-timer="seeded01"]');
    await expect(row).toContainText("Loid Voca");
    await expect(row).toContainText("Every 8 h from");
    await expect(row).toContainText("Spend the Voca");
    await expect(row.locator("[data-timer-countdown]")).not.toBeEmpty();
    await expect(row.locator("[data-timer-restart]")).toBeVisible();
  });

  test("creates, edits, switches off and deletes a timer", async () => {
    await openTimers();
    await page.locator("[data-timer-new]").click();
    await page.locator("[data-timer-name]").fill("Yonta plumes");
    await page.locator("[data-timer-repeat]").selectOption("weekly");
    await page.locator("[data-timer-weekday]").selectOption("1");
    await page.locator("[data-timer-time]").fill("18:30");
    await page.locator("[data-timer-zone]").selectOption("utc");
    await page.locator("[data-timer-notes]").fill("Trade in at Yonta");
    await expect(page.locator("[data-timer-preview]")).toContainText("Next ring");
    await page.screenshot({
      path: test.info().outputPath("custom-timers-editor.png"),
      animations: "disabled",
    });
    await page.locator("[data-timer-save]").click();
    await expect(page.locator("[data-timer-form]")).toHaveCount(0);

    const created = stored().find((timer) => timer.name === "Yonta plumes");
    expect(created).toMatchObject({
      notes: "Trade in at Yonta",
      enabled: true,
      schedule: { kind: "weekly", weekday: 1, minutes: 18 * 60 + 30, utc: true },
    });
    const row = page.locator(`[data-timer="${created!.id}"]`);
    await expect(row).toContainText(/Every Monday at (18:30|06:30 PM) UTC/);
    await expect(row.locator("[data-timer-restart]")).toHaveCount(0);
    await page.screenshot({
      path: test.info().outputPath("custom-timers-list.png"),
      animations: "disabled",
    });

    await row.locator("[data-timer-toggle]").uncheck();
    await expect.poll(() => stored().find((t) => t.id === created!.id)?.enabled).toBe(false);

    await row.locator("[data-timer-edit]").click();
    await expect(page.locator("[data-timer-name]")).toHaveValue("Yonta plumes");
    await page.locator("[data-timer-name]").fill("Yonta Voidplumes");
    await page.locator("[data-timer-save]").click();
    await expect(row).toContainText("Yonta Voidplumes");
    expect(stored().find((t) => t.id === created!.id)).toMatchObject({
      name: "Yonta Voidplumes",
      enabled: false,
    });

    await row.locator("[data-timer-delete]").click();
    await expect(row).toHaveCount(0);
    expect(stored().some((t) => t.id === created!.id)).toBe(false);
  });

  test("offers quick starts when there are no timers", async () => {
    await openTimers();
    await page.locator('[data-timer="seeded01"] [data-timer-delete]').click();
    await expect(page.locator("[data-timers-empty]")).toBeVisible();
    await page.locator('[data-timer-preset="weeklyReset"]').click();
    await expect(page.locator("[data-timer-name]")).toHaveValue("Weekly reset");
    await expect(page.locator("[data-timer-zone]")).toHaveValue("utc");
    await page.locator("[data-timer-save]").click();
    await expect(page.locator("[data-timers-empty]")).toHaveCount(0);
    expect(stored()).toHaveLength(1);
    expect(stored()[0].schedule).toEqual({ kind: "weekly", weekday: 1, minutes: 0, utc: true });
  });
});
