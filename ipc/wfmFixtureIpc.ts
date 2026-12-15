// E2E-only in-memory WFM fixture, disabled in packaged builds.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { app } from "electron";

import { assertMainRendererSender, handleAuthorized } from "./ipcSecurity";
import {
  parseCloseOrderPayload,
  parseSetVisiblePayload,
  parseStatusPayload,
  parseUpdateOrderPayload,
} from "./wfmValidators";
import { withScope } from "../services/logger";
import { sleep } from "../services/sleep";
import { configureTradeWorkbench, type WorkbenchOrderApi } from "../services/tradeWorkbench";
import type { WfmContract } from "../config/shared/wfmContracts";
import {
  WFM_SIGNIN,
  WFM_SIGNOUT,
  WFM_SESSION,
  WFM_GET_ORDERS,
  WFM_GET_CONTRACTS,
  WFM_CREATE_ORDER,
  WFM_UPDATE_ORDER,
  WFM_DELETE_ORDER,
  WFM_CLOSE_ORDER,
  WFM_SET_VISIBLE,
  WFM_SEARCH_ITEMS,
  WFM_LOOKUP_ITEM,
  WFM_GET_ME,
  WFM_SET_STATUS,
  WFM_PRESENCE_STATE,
} from "../config/shared/ipcChannels";

const log = withScope("wfmFixtureIpc");

interface FixtureOrder {
  id: string;
  orderType: string;
  platinum: number;
  quantity: number;
  perTrade?: number;
  visible: boolean;
  modRank: number | null;
  subtype?: string | null;
  itemId: string | null;
  itemName: string;
  itemUrlName: string | null;
  itemThumb: string | null;
}

interface FixtureData {
  sell: FixtureOrder[];
  buy: FixtureOrder[];
  contracts: WfmContract[];
  session: { loggedIn: boolean };
  workbenchDelayMs?: number;
}

const FIXTURE_SESSION = { loggedIn: true, userName: "E2E Tester", platform: "pc" };
const FIXTURE_SIGNED_OUT_SESSION = { loggedIn: false, userName: null, platform: "pc" };

function loadFixture(file: string): FixtureData {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<FixtureData>;
  return {
    sell: Array.isArray(parsed.sell) ? parsed.sell : [],
    buy: Array.isArray(parsed.buy) ? parsed.buy : [],
    contracts: Array.isArray(parsed.contracts) ? parsed.contracts : [],
    session: parsed.session ?? FIXTURE_SESSION,
    workbenchDelayMs: parsed.workbenchDelayMs ?? 0,
  };
}

export function registerWfmFixtures(): boolean {
  const file = process.env.WFHELPER_WFM_FIXTURES;
  if (!file) return false;
  if (app.isPackaged) {
    log.warn("[WFMFixtures] WFHELPER_WFM_FIXTURES ignored in packaged build");
    return false;
  }

  const { session: initialSession, ...orders } = loadFixture(file);
  let session = initialSession;
  log.warn(
    `[WFMFixtures] serving WFM IPC from fixtures (${orders.sell.length} sell / ${orders.buy.length} buy):`,
    file,
  );

  const allOrders = () => [...orders.sell, ...orders.buy];

  // Rewriting the fixture mid-run stands in for a change made outside the app.
  let fixtureMtimeMs = 0;
  const syncFixtureFromDisk = (): void => {
    try {
      const mtimeMs = fs.statSync(file).mtimeMs;
      if (mtimeMs === fixtureMtimeMs) return;
      const reloaded = loadFixture(file);
      if (fixtureMtimeMs !== 0) {
        orders.sell = reloaded.sell;
        orders.buy = reloaded.buy;
        orders.contracts = reloaded.contracts;
        orders.workbenchDelayMs = reloaded.workbenchDelayMs;
        session = reloaded.session;
      }
      fixtureMtimeMs = mtimeMs;
    } catch (err) {
      log.warn("[WFMFixtures] fixture reload failed:", String(err));
    }
  };
  syncFixtureFromDisk();

  function updateFixtureOrder(
    orderId: string,
    updates: Partial<
      Pick<FixtureOrder, "platinum" | "quantity" | "visible" | "modRank" | "subtype">
    >,
  ) {
    syncFixtureFromDisk();
    const order = allOrders().find((entry) => entry.id === orderId);
    if (!order) return null;
    if (typeof updates.platinum === "number") order.platinum = updates.platinum;
    if (typeof updates.quantity === "number") order.quantity = updates.quantity;
    if (typeof updates.visible === "boolean") order.visible = updates.visible;
    if (typeof updates.modRank === "number") order.modRank = updates.modRank;
    if (typeof updates.subtype === "string") order.subtype = updates.subtype;
    return { id: order.id };
  }

  const api: WorkbenchOrderApi = {
    async lookupItemIdBySlug(slug) {
      syncFixtureFromDisk();
      return (
        allOrders().find((order) => order.itemUrlName === slug && order.itemId)?.itemId ?? null
      );
    },
    async updateOrder(orderId, updates) {
      await sleep(orders.workbenchDelayMs ?? 0);
      const result = updateFixtureOrder(orderId, updates);
      if (!result) throw new Error("Order not found.");
      return result;
    },
    async createOrder(params) {
      await sleep(orders.workbenchDelayMs ?? 0);
      syncFixtureFromDisk();
      const item = allOrders().find((entry) => entry.itemId === params.itemId);
      if (!item) throw new Error("Item not found in fixture.");
      const id = randomBytes(12).toString("hex");
      orders.sell.push({
        ...params,
        id,
        modRank: params.modRank ?? null,
        itemName: item.itemName,
        itemUrlName: item.itemUrlName,
        itemThumb: item.itemThumb,
      });
      return { id };
    },
    async getMyOrders() {
      syncFixtureFromDisk();
      return {
        sell: orders.sell.map(({ id, platinum, quantity, modRank, itemUrlName, subtype }) => ({
          id,
          platinum,
          quantity,
          modRank,
          itemUrlName,
          subtype,
        })),
      };
    },
  };
  configureTradeWorkbench({ api });

  handleAuthorized(WFM_SIGNIN, assertMainRendererSender, async () => FIXTURE_SESSION);
  handleAuthorized(WFM_SIGNOUT, assertMainRendererSender, async () => FIXTURE_SIGNED_OUT_SESSION);
  handleAuthorized(WFM_SESSION, assertMainRendererSender, async () => {
    syncFixtureFromDisk();
    return session.loggedIn ? FIXTURE_SESSION : FIXTURE_SIGNED_OUT_SESSION;
  });
  handleAuthorized(WFM_GET_ORDERS, assertMainRendererSender, async () => {
    syncFixtureFromDisk();
    if (!session.loggedIn) return { error: "Not logged in to Warframe.market." };
    return {
      sell: orders.sell.map((entry) => ({ ...entry })),
      buy: orders.buy.map((entry) => ({ ...entry })),
    };
  });
  handleAuthorized(WFM_GET_CONTRACTS, assertMainRendererSender, async () => {
    syncFixtureFromDisk();
    // The live route fails the same way once the account is gone.
    if (!session.loggedIn) return { error: "Not logged in to Warframe.market." };
    return {
      contracts: orders.contracts.map((entry) => ({ ...entry })),
      page: 1,
      totalPages: 1,
      hasMore: false,
    };
  });
  handleAuthorized(WFM_CREATE_ORDER, assertMainRendererSender, async () => ({
    error: "Order creation is not available in fixture mode.",
  }));
  handleAuthorized(WFM_UPDATE_ORDER, assertMainRendererSender, async (_event, payload) => {
    const parsed = parseUpdateOrderPayload(payload);
    if (!parsed) return { error: "Invalid update-order payload." };
    return updateFixtureOrder(parsed.orderId, parsed.updates)
      ? { ok: true }
      : { error: "Order not found." };
  });
  handleAuthorized(WFM_DELETE_ORDER, assertMainRendererSender, async (_event, payload) => {
    const orderId = (payload as { orderId?: unknown } | null)?.orderId;
    orders.sell = orders.sell.filter((entry) => entry.id !== orderId);
    orders.buy = orders.buy.filter((entry) => entry.id !== orderId);
    return { ok: true };
  });
  handleAuthorized(WFM_CLOSE_ORDER, assertMainRendererSender, async (_event, payload) => {
    const parsed = parseCloseOrderPayload(payload);
    if (!parsed) return { error: "Invalid close-order payload." };
    const order = allOrders().find((entry) => entry.id === parsed.orderId);
    if (!order) return { error: "Order not found." };
    // WFM closes whole trades only: a multiple of perTrade, at most the listed quantity.
    if (parsed.quantity > order.quantity || parsed.quantity % (order.perTrade ?? 1) !== 0) {
      return { error: "Close quantity must be whole trades of the listing." };
    }
    order.quantity -= parsed.quantity;
    if (order.quantity < 1) {
      orders.sell = orders.sell.filter((entry) => entry.id !== order.id);
      orders.buy = orders.buy.filter((entry) => entry.id !== order.id);
    }
    return { closed: true, id: order.id };
  });
  handleAuthorized(WFM_SET_VISIBLE, assertMainRendererSender, async (_event, payload) => {
    const parsed = parseSetVisiblePayload(payload);
    if (!parsed) return { error: "Invalid set-visible payload." };
    for (const order of allOrders()) {
      if (parsed.orderIds.includes(order.id)) order.visible = parsed.visible;
    }
    return { ok: true };
  });
  handleAuthorized(WFM_SEARCH_ITEMS, assertMainRendererSender, async () => []);
  handleAuthorized(WFM_LOOKUP_ITEM, assertMainRendererSender, async (_event, payload) => {
    const slug = (payload as { slug?: unknown } | null)?.slug;
    const order = allOrders().find((entry) => entry.itemUrlName === slug);
    if (!order) return { error: "Item not found in fixture." };
    return {
      id: order.itemId,
      item_name: order.itemName,
      url_name: order.itemUrlName,
      thumb: order.itemThumb,
      icon: null,
      maxRank: order.modRank == null ? null : Math.max(1, order.modRank),
      subtypes:
        order.subtype === "regular" || order.subtype === "atragraph"
          ? ["regular", "atragraph"]
          : [],
    };
  });
  handleAuthorized(WFM_GET_ME, assertMainRendererSender, async () => ({ status: "online" }));
  // A pick sticks, so the presence read after it reports what was set.
  let fixtureStatus = "online";
  handleAuthorized(WFM_SET_STATUS, assertMainRendererSender, async (_event, payload) => {
    const parsed = parseStatusPayload(payload);
    if (!parsed) return { error: "Invalid status." };
    fixtureStatus = parsed.status;
    return { status: parsed.status };
  });
  handleAuthorized(WFM_PRESENCE_STATE, assertMainRendererSender, async () => ({
    status: fixtureStatus,
    expiresAt: null,
    autoActive: false,
    awayActive: false,
    pushError: null,
  }));

  return true;
}
