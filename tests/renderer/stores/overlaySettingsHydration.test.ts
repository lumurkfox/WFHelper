import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  error: vi.fn(),
  listeners: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("../../../src/lib/ipc.js", () => ({
  invoke: mocks.invoke,
  on: (channel: string, cb: (payload: unknown) => void) => {
    mocks.listeners.set(channel, cb);
    return () => mocks.listeners.delete(channel);
  },
}));
vi.mock("../../../src/lib/log.js", () => ({ log: { error: mocks.error } }));

type Store = typeof import("../../../src/stores/overlaySettings");

async function freshStore(): Promise<Store> {
  vi.resetModules();
  mocks.invoke.mockReset();
  mocks.error.mockReset();
  mocks.listeners.clear();
  return import("../../../src/stores/overlaySettings.js");
}

beforeEach(() => {
  mocks.invoke.mockReset();
});

describe("ensureOverlaySettingsLoaded", () => {
  it("takes the watch list main sends after another window changes it", async () => {
    const store = await freshStore();
    mocks.invoke.mockResolvedValue({ bountyAlerts: [] });
    await store.ensureOverlaySettingsLoaded();
    const alerts = [
      { id: "a", syndicateKey: "HexSyndicate", jobKey: "challenge:X", missionType: "Survival" },
    ];

    mocks.listeners.get("bounty-alerts-updated")?.(alerts);

    expect(get(store.overlaySettings).bountyAlerts).toEqual(alerts);
    expect(mocks.listeners.size).toBe(1);
  });

  it("replaces the defaults with what main has saved", async () => {
    const store = await freshStore();
    expect(get(store.overlaySettings).wfmAwayIdleEnabled).toBe(false);
    mocks.invoke.mockResolvedValue({ wfmAwayIdleEnabled: true, wfmAwayIdleMinutes: 1 });

    await store.ensureOverlaySettingsLoaded();

    expect(get(store.overlaySettings).wfmAwayIdleEnabled).toBe(true);
    expect(get(store.overlaySettings).wfmAwayIdleMinutes).toBe(1);
    expect(get(store.overlaySettingsLoaded)).toBe(true);
  });

  it("asks main once however many views call in", async () => {
    const store = await freshStore();
    mocks.invoke.mockResolvedValue({ wfmAutoIngameEnabled: true });

    await Promise.all([
      store.ensureOverlaySettingsLoaded(),
      store.ensureOverlaySettingsLoaded(),
      store.ensureOverlaySettingsLoaded(),
    ]);
    await store.ensureOverlaySettingsLoaded();

    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("lets a later view retry after a failed load", async () => {
    const store = await freshStore();
    mocks.invoke.mockRejectedValueOnce(new Error("ipc down"));

    await store.ensureOverlaySettingsLoaded();
    expect(get(store.overlaySettingsLoaded)).toBe(false);

    mocks.invoke.mockResolvedValue({ wfmAutoIngameEnabled: true });
    await store.ensureOverlaySettingsLoaded();

    expect(get(store.overlaySettings).wfmAutoIngameEnabled).toBe(true);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });
});
