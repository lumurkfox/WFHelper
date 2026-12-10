import { beforeEach, describe, expect, it, vi } from "vitest";

import { RIVENS_SEARCH_AUCTIONS } from "../../config/shared/ipcChannels";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

const h = vi.hoisted(() => ({
  handlers: new Map<string, unknown>(),
  searchSimilarRivens: vi.fn(),
}));

vi.mock("../../ipc/ipcSecurity", () => ({
  assertMainRendererSender: vi.fn(),
  handleAuthorized: (channel: string, _guard: unknown, handler: unknown) => {
    h.handlers.set(channel, handler);
  },
}));
vi.mock("../../ipc/context", () => ({ default: {} }));
vi.mock("../../services/rivenFingerprint", () => ({}));
vi.mock("../../services/rivenGrading", () => ({}));
vi.mock("../../services/rivenBestAttributes", () => ({}));
vi.mock("../../services/rivenConstants", () => ({ isMultiplierTag: vi.fn() }));
vi.mock("../../services/wfmRivenItems", () => ({ getRivenWeaponSlugs: vi.fn() }));
vi.mock("../../services/rivenData", () => ({
  getRivenFamilySlug: (weapon: string) => (weapon === "Unknown" ? "" : "akarius"),
}));
vi.mock("../../services/wfmRivenSearch", () => ({ searchSimilarRivens: h.searchSimilarRivens }));

async function search(weapon: string): Promise<unknown> {
  h.handlers.clear();
  vi.resetModules();
  (await import("../../ipc/rivensIpc")).register();
  return (h.handlers.get(RIVENS_SEARCH_AUCTIONS) as Handler)({}, weapon, [], []);
}

describe("riven auction search over IPC", () => {
  beforeEach(() => h.searchSimilarRivens.mockReset());

  it("carries listings with an ok status", async () => {
    h.searchSimilarRivens.mockResolvedValue({ status: "ok", listings: [{ id: "a1" }] });

    expect(await search("Akarius")).toEqual({ status: "ok", listings: [{ id: "a1" }] });
  });

  it("keeps a real empty answer an ok status with no listings", async () => {
    h.searchSimilarRivens.mockResolvedValue({ status: "ok", listings: [] });

    expect(await search("Akarius")).toEqual({ status: "ok", listings: [] });
  });

  it("reports unavailable with a warframe.market link instead of an empty list", async () => {
    h.searchSimilarRivens.mockResolvedValue({ status: "unavailable", reason: "clearance-empty" });

    expect(await search("Akarius")).toEqual({
      status: "unavailable",
      marketUrl: "https://warframe.market/auctions/search?type=riven&weapon_url_name=akarius",
    });
  });

  it("answers an unknown weapon as ok and empty without searching", async () => {
    expect(await search("Unknown")).toEqual({ status: "ok", listings: [] });
    expect(h.searchSimilarRivens).not.toHaveBeenCalled();
  });
});
