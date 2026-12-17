import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("electron", () => ({ app: { isPackaged: false } }));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: h.info, warn: h.warn, error: vi.fn() }),
}));

import {
  LIVE_VENDOR_MANIFESTS,
  buildVendorInfoUrl,
  getLiveVendors,
  onLiveVendorsChanged,
  parseVendorInfo,
  refreshLiveVendors,
  resetLiveVendorsForTest,
  type VendorGet,
} from "../../services/vendorLive";

const AUTHZ = "?accountId=0123456789abcdef01234567&nonce=987654321";
const YONTA = LIVE_VENDOR_MANIFESTS[0];
const NOW = Date.parse("2026-12-17T10:00:00Z");
const END = Date.parse("2026-12-17T16:00:00Z");
const date = (ms: number) => ({ $date: { $numberLong: String(ms) } });

function answer(manifest: string, extra: Record<string, unknown> = {}) {
  return {
    VendorInfo: {
      _id: { $oid: "0" },
      TypeName: manifest,
      ItemManifest: [
        {
          StoreItem: "/Lotus/Types/StoreItems/Packages/Tasks/Zariman/AchimedeanTaskA",
          ItemPrices: [{ ItemType: "/Lotus/Types/Items/MiscItems/Voidshell", ItemCount: 3 }],
          Bin: "BIN_0",
          Expiry: date(END),
          PurchaseQuantityLimit: 1,
          Id: { $oid: "1" },
        },
      ],
      Expiry: date(END),
      ...extra,
    },
  };
}

const reply = (statusCode: number, body: unknown) => ({
  statusCode,
  body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
});

function logged() {
  return [...h.info.mock.calls, ...h.warn.mock.calls].flat().map(String).join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  resetLiveVendorsForTest();
  delete process.env.WFHELPER_VENDOR_FIXTURES;
});

describe("buildVendorInfoUrl", () => {
  it("passes the inventory auth through and encodes the manifest path", () => {
    expect(buildVendorInfoUrl("api.warframe.com", AUTHZ, YONTA)).toBe(
      `https://api.warframe.com/api/getVendorInfo.php${AUTHZ}&vendor=` +
        "%2FLotus%2FTypes%2FGame%2FVendorManifests%2FZariman%2FZarimanCommisionsManifestArchimedean",
    );
  });

  it("refuses an auth string that is not a query", () => {
    expect(() => buildVendorInfoUrl("api.warframe.com", "accountId=1", YONTA)).toThrow(
      "Malformed auth query",
    );
    expect(() => buildVendorInfoUrl("api.warframe.com", "?a=1#x", YONTA)).toThrow();
  });
});

describe("parseVendorInfo", () => {
  it("reads the vendor expiry and the offers", () => {
    expect(parseVendorInfo(JSON.stringify(answer(YONTA)), YONTA, NOW)).toEqual({
      typeName: YONTA,
      expiryMs: END,
      offers: [
        {
          storeItem: "/Lotus/Types/StoreItems/Packages/Tasks/Zariman/AchimedeanTaskA",
          expiryMs: END,
        },
      ],
      fetchedAt: NOW,
    });
  });

  it("accepts a Vendor root and numeric dates", () => {
    const body = { Vendor: { TypeName: YONTA, Expiry: { $date: END }, ItemManifest: [] } };
    expect(parseVendorInfo(JSON.stringify(body), YONTA, NOW)).toMatchObject({
      expiryMs: END,
      offers: [],
    });
  });

  it("falls back to offer expiries when the vendor expiry is missing", () => {
    const parsed = parseVendorInfo(
      JSON.stringify(answer(YONTA, { Expiry: undefined })),
      YONTA,
      NOW,
    );
    expect(parsed).toMatchObject({ expiryMs: null, offers: [{ expiryMs: END }] });
  });

  it("rejects an answer with no expiry anywhere", () => {
    const body = answer(YONTA, { Expiry: undefined });
    body.VendorInfo.ItemManifest[0].Expiry = { $date: { $numberLong: "soon" } };
    expect(parseVendorInfo(JSON.stringify(body), YONTA, NOW)).toBeNull();
  });

  it("rejects garbage, other vendors and unexpected shapes", () => {
    expect(parseVendorInfo("<html>500</html>", YONTA, NOW)).toBeNull();
    expect(parseVendorInfo("null", YONTA, NOW)).toBeNull();
    expect(parseVendorInfo("[]", YONTA, NOW)).toBeNull();
    expect(parseVendorInfo(JSON.stringify({ VendorInfo: "x" }), YONTA, NOW)).toBeNull();
    expect(
      parseVendorInfo(JSON.stringify(answer(LIVE_VENDOR_MANIFESTS[1])), YONTA, NOW),
    ).toBeNull();
    const junkItems = answer(YONTA, { ItemManifest: [null, 3, { StoreItem: 5 }] });
    expect(parseVendorInfo(JSON.stringify(junkItems), YONTA, NOW)).toMatchObject({ offers: [] });
  });
});

describe("refreshLiveVendors", () => {
  it("stores every vendor, logs one info line without auth and notifies", async () => {
    const get = vi.fn<VendorGet>(async (url) => {
      const manifest = decodeURIComponent(url.split("vendor=")[1]);
      return reply(200, answer(manifest));
    });
    const changed = vi.fn();
    onLiveVendorsChanged(changed);

    await refreshLiveVendors(AUTHZ, "api.warframe.com", get);

    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[0][0]).toContain(AUTHZ);
    expect(get.mock.calls[0][2]).toBeLessThanOrEqual(512 * 1024);
    expect([...getLiveVendors().keys()]).toEqual([...LIVE_VENDOR_MANIFESTS]);
    expect(h.info).toHaveBeenCalledOnce();
    expect(h.info.mock.calls[0][0]).toContain(
      "ZarimanCommisionsManifestArchimedean until 2026-12-17T16:00:00.000Z (1 offers)",
    );
    expect(h.warn).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledOnce();
    expect(logged()).not.toMatch(/accountId|nonce|0123456789abcdef|987654321/);
  });

  it("stops at HTTP 500, keeps nothing and warns once with the status only", async () => {
    const get = vi.fn<VendorGet>(async () => reply(500, "Internal error for accountId=x"));

    await refreshLiveVendors(AUTHZ, "api.warframe.com", get);

    expect(get).toHaveBeenCalledOnce();
    expect(getLiveVendors().size).toBe(0);
    expect(h.warn).toHaveBeenCalledOnce();
    expect(h.warn.mock.calls[0][0]).toBe(
      "Live vendor stock unavailable (HTTP 500); showing possible stock.",
    );
    expect(h.info).not.toHaveBeenCalled();
    expect(logged()).not.toMatch(/accountId|nonce/);
  });

  it("drops earlier live stock when a later poll fails", async () => {
    await refreshLiveVendors(AUTHZ, "api.warframe.com", async (url) =>
      reply(200, answer(decodeURIComponent(url.split("vendor=")[1]))),
    );
    expect(getLiveVendors().size).toBe(3);
    const changed = vi.fn();
    onLiveVendorsChanged(changed);

    await refreshLiveVendors(AUTHZ, "api.warframe.com", async () => {
      throw new Error(`connect failed https://api.warframe.com/api/getVendorInfo.php${AUTHZ}`);
    });

    expect(getLiveVendors().size).toBe(0);
    expect(changed).toHaveBeenCalledOnce();
    expect(h.warn.mock.calls.at(-1)?.[0]).toBe(
      "Live vendor stock unavailable (request failed); showing possible stock.",
    );
    expect(logged()).not.toMatch(/accountId|nonce/);
  });

  it("keeps the vendors that answered and reports a malformed one", async () => {
    const get = vi.fn<VendorGet>(async (url) => {
      const manifest = decodeURIComponent(url.split("vendor=")[1]);
      return manifest === YONTA ? reply(200, "not json") : reply(200, answer(manifest));
    });

    await refreshLiveVendors(AUTHZ, "api.warframe.com", get);

    expect([...getLiveVendors().keys()]).toEqual(LIVE_VENDOR_MANIFESTS.slice(1));
    expect(h.warn).toHaveBeenCalledWith(
      "Live vendor stock unavailable (HTTP 200, unexpected response); showing possible stock.",
    );
  });

  it("shares one request round and discards a run the poll abandoned", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const get = vi.fn<VendorGet>(async (url) => {
      await gate;
      return reply(200, answer(decodeURIComponent(url.split("vendor=")[1])));
    });
    const first = refreshLiveVendors(AUTHZ, "api.warframe.com", get, () => false);
    expect(refreshLiveVendors(AUTHZ, "api.warframe.com", get)).toBe(first);
    release();
    await first;

    expect(get).toHaveBeenCalledOnce();
    expect(getLiveVendors().size).toBe(0);
    expect(h.info).not.toHaveBeenCalled();
  });
});
