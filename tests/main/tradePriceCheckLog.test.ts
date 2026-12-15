import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  info: vi.fn(),
  onOpen: null as ((trade: unknown, dialog: number) => void) | null,
  coverage: { matches: [] as unknown[], priceOnly: [] as unknown[], complete: true },
  show: vi.fn(),
}));

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: hoisted.info, warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/wfmSession", () => ({ getToken: () => "token" }));
vi.mock("../../services/tradeWfmMatcher", () => ({
  matchTradeToOrdersWithCoverage: async () => hoisted.coverage,
}));
vi.mock("../../services/tradeDialogWatch", () => ({
  isTradeDialogPending: () => true,
  onTradeDialogOpen: (handler: (trade: unknown, dialog: number) => void) => {
    hoisted.onOpen = handler;
  },
}));
vi.mock("../../ipc/tradeNotificationIpc", () => ({ showTradeNotification: hoisted.show }));
vi.mock("../../ipc/worldStateIpc", () => ({ sendDesktopNotificationRaw: vi.fn() }));

import { registerTradePriceCheck } from "../../services/tradePriceCheck";

const sale = { type: "sale", platChange: 50, partner: "Buyer", items: [] };

async function openDialog(): Promise<void> {
  hoisted.onOpen?.(sale, 1);
  await vi.waitFor(() => expect(hoisted.info).toHaveBeenCalled());
}

describe("price check log", () => {
  beforeEach(() => {
    hoisted.info.mockReset();
    hoisted.show.mockReset();
    hoisted.coverage = { matches: [], priceOnly: [], complete: true };
    registerTradePriceCheck();
  });

  it("logs a trade with no priced listing as unpriced, not as meeting the price", async () => {
    await openDialog();

    const lines = hoisted.info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("meets the listing price"))).toBe(false);
    expect(lines.some((line) => line.includes("no listing of yours is priced"))).toBe(true);
    expect(hoisted.show).not.toHaveBeenCalled();
  });

  it("logs a priced trade at or above its listing as meeting the price", async () => {
    hoisted.coverage = {
      matches: [{ kind: "order", platinum: 40, quantity: 1 }],
      priceOnly: [],
      complete: true,
    };

    await openDialog();

    const lines = hoisted.info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("meets the listing price"))).toBe(true);
  });
});
