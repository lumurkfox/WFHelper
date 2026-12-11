import { beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), tradeInvoke: vi.fn(), addToast: vi.fn() }));

vi.mock("../../../src/lib/ipc.js", () => ({
  invoke: mocks.invoke,
  tradeInvoke: mocks.tradeInvoke,
}));

vi.mock("../../../src/stores/toasts.js", () => ({ addToast: mocks.addToast }));

import { handleWfmNotification } from "../../../src/lib/wfmNotifications.js";
import { refreshWfmPresence, setWfmStatus } from "../../../src/lib/wfm/presence.js";
import { marketViewState, setMarketViewState } from "../../../src/stores/market.js";
import type { WfmPresenceState } from "../../../src/types/market.js";

function presence(patch: Partial<WfmPresenceState> = {}): WfmPresenceState {
  return {
    status: null,
    expiresAt: null,
    autoActive: false,
    awayActive: false,
    pushError: null,
    ...patch,
  };
}

describe("wfm presence helper", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.tradeInvoke.mockReset();
    mocks.addToast.mockReset();
    setMarketViewState({
      status: null,
      statusExpiresAt: null,
      statusAutoActive: false,
      statusAwayActive: false,
      statusPushError: null,
    });
  });

  it("sends the pick and takes main's confirmed state", async () => {
    setMarketViewState({ status: "online", statusAutoActive: true, statusAwayActive: true });
    mocks.tradeInvoke.mockResolvedValue({ status: "invisible" });
    mocks.invoke.mockResolvedValue(presence({ status: "invisible" }));

    await setWfmStatus("invisible");

    expect(mocks.tradeInvoke).toHaveBeenCalledWith("wfmSetStatus", "invisible");
    expect(mocks.invoke).toHaveBeenCalledWith("wfmPresenceState");
    const state = get(marketViewState);
    expect(state.status).toBe("invisible");
    expect(state.statusAutoActive).toBe(false);
    expect(state.statusAwayActive).toBe(false);
  });

  it("ends on main's state when an older pick resolves after a newer one failed", async () => {
    setMarketViewState({ status: "online" });
    let finishFirst: (value: { status: string }) => void = () => {};
    mocks.tradeInvoke
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
      .mockRejectedValueOnce(new Error("rate limited"));
    // Main never recorded either pick: it still holds what was last confirmed.
    mocks.invoke.mockResolvedValue(presence({ status: "online" }));

    const first = setWfmStatus("invisible");
    await setWfmStatus("ingame");
    expect(mocks.addToast).toHaveBeenCalledTimes(1);

    // The superseded pick comes back in the success shape.
    finishFirst({ status: "invisible" });
    await first;

    expect(get(marketViewState).status).toBe("online");
    expect(mocks.addToast).toHaveBeenCalledTimes(1);
  });

  it("skips the call when the status already matches", async () => {
    setMarketViewState({ status: "ingame", statusAutoActive: true });

    await setWfmStatus("ingame");

    expect(mocks.tradeInvoke).not.toHaveBeenCalled();
    expect(get(marketViewState).statusAutoActive).toBe(true);
  });

  it("keeps the old status when the mutation fails", async () => {
    setMarketViewState({ status: "online" });
    mocks.tradeInvoke.mockRejectedValue(new Error("offline"));

    mocks.invoke.mockResolvedValue(presence({ status: "online" }));

    await expect(setWfmStatus("invisible")).resolves.toBeUndefined();
    expect(get(marketViewState).status).toBe("online");
    expect(mocks.addToast).toHaveBeenCalledWith(expect.objectContaining({ level: "warning" }));
  });

  it("keeps the old status, warns and re-reads when warframe.market refuses the pick", async () => {
    setMarketViewState({ status: "online", statusAutoActive: true });
    mocks.tradeInvoke.mockResolvedValue({
      error: "Couldn't update your warframe.market status: rate limited",
    });
    mocks.invoke.mockResolvedValue(presence({ status: "ingame", autoActive: true }));

    await setWfmStatus("invisible");

    expect(mocks.addToast).toHaveBeenCalledTimes(1);
    const toast = mocks.addToast.mock.calls[0][0];
    expect(toast.level).toBe("warning");
    expect(toast.title).toBe("Status not changed");
    expect(toast.message).not.toContain("Couldn't update");
    expect(toast.message).toContain("too many requests");
    expect(toast.message).toContain("Try again");
    expect(mocks.invoke).toHaveBeenCalledWith("wfmPresenceState");
    // The re-read shows what warframe.market really holds, not the pick.
    const state = get(marketViewState);
    expect(state.status).toBe("ingame");
    expect(state.statusAutoActive).toBe(true);
  });

  it("names the cause in plain words instead of the raw transport error", async () => {
    mocks.invoke.mockResolvedValue(presence({ status: "online" }));

    setMarketViewState({ status: "online" });
    mocks.tradeInvoke.mockResolvedValue({
      error: "Couldn't update your warframe.market status: Unexpected server response: 403",
    });
    await setWfmStatus("invisible");
    expect(mocks.addToast.mock.calls[0][0].message).toBe(
      "warframe.market's site protection blocked the connection. Wait a few minutes, then try again.",
    );

    mocks.addToast.mockReset();
    mocks.tradeInvoke.mockResolvedValue({ error: "Not logged in to Warframe.market. " });
    await setWfmStatus("invisible");
    expect(mocks.addToast.mock.calls[0][0].message).toBe(
      "You are signed out of warframe.market. Sign in again on the Market tab, then try again.",
    );
  });

  it("does not warn when the pick lands", async () => {
    setMarketViewState({ status: "online", statusPushError: "old failure" });
    mocks.tradeInvoke.mockResolvedValue({ status: "invisible" });
    mocks.invoke.mockResolvedValue(presence({ status: "invisible" }));

    await setWfmStatus("invisible");

    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(get(marketViewState).statusPushError).toBeNull();
  });

  it("applies every field of a presence read", async () => {
    mocks.invoke.mockResolvedValue({
      status: "ingame",
      expiresAt: 1234,
      autoActive: true,
      awayActive: false,
      pushError: null,
    });

    await refreshWfmPresence();

    const state = get(marketViewState);
    expect(state.status).toBe("ingame");
    expect(state.statusExpiresAt).toBe(1234);
    expect(state.statusAutoActive).toBe(true);
    expect(state.statusPushError).toBeNull();
  });

  it("carries a failed automatic push into the store from a read and from a broadcast", async () => {
    mocks.invoke.mockResolvedValue(presence({ status: "online", pushError: "rate limited" }));
    await refreshWfmPresence();
    expect(get(marketViewState).statusPushError).toBe("rate limited");

    handleWfmNotification({ type: "presence", ...presence({ status: "online" }) }, (key) => key);
    expect(get(marketViewState).statusPushError).toBeNull();

    handleWfmNotification(
      { type: "presence", ...presence({ status: "online", pushError: "offline" }) },
      (key) => key,
    );
    expect(get(marketViewState).statusPushError).toBe("offline");
  });

  it("leaves the store alone when the presence read fails", async () => {
    setMarketViewState({ status: "online" });
    mocks.invoke.mockRejectedValue(new Error("offline"));

    await expect(refreshWfmPresence()).resolves.toBeUndefined();
    expect(get(marketViewState).status).toBe("online");
  });
});
