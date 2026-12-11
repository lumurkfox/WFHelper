import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  nativeSends: [] as Array<{ title: string; body: string }>,
  webhookSends: [] as Array<{ source: string; title: string; body: string }>,
  routes: { native: true, webhook: false },
  getStatus: async (): Promise<{ isFocused: boolean }> => ({ isFocused: false }),
}));

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }),
}));

vi.mock("../../ipc/worldStateIpc", () => ({
  sendDesktopNotificationRaw: (title: string, body: string) => {
    h.nativeSends.push({ title, body });
  },
}));

vi.mock("../../services/warframeStatus", () => ({
  getStatus: () => h.getStatus(),
}));

// Stands in for the channel layer's routing table; the real one has its own suite.
vi.mock("../../services/notificationChannels", () => ({
  dispatch: (
    payload: { source: string; title: string; body: string },
    deliverNative?: () => void,
  ) => {
    if (h.routes.native) deliverNative?.();
    if (h.routes.webhook) h.webhookSends.push(payload);
  },
}));

import {
  OVERLAY_SETTINGS_DEFAULTS,
  type OverlaySettings,
} from "../../config/runtime/overlaySettings";
import ctx from "../../ipc/context";
import { notifyInGameMessage } from "../../ipc/messageNotificationIpc";

function setLegacySwitch(enabled: boolean, whileFocused = false): void {
  ctx.overlaySettings = {
    ...OVERLAY_SETTINGS_DEFAULTS,
    messageNotificationsEnabled: enabled,
    messageNotificationsWhileFocused: whileFocused,
  } as OverlaySettings;
}

describe("whisper notification routing", () => {
  beforeEach(() => {
    h.nativeSends.length = 0;
    h.webhookSends.length = 0;
    h.getStatus = async () => ({ isFocused: false });
  });

  it("reaches the webhook when the legacy toggle is off", async () => {
    h.routes = { native: true, webhook: true };
    setLegacySwitch(false);
    await notifyInGameMessage("Tenno");
    expect(h.nativeSends).toEqual([]);
    expect(h.webhookSends.map((send) => send.source)).toEqual(["whisper"]);
  });

  it("sends the toast only when the legacy toggle is on and the webhook route is off", async () => {
    h.routes = { native: true, webhook: false };
    setLegacySwitch(true);
    await notifyInGameMessage("Tenno");
    expect(h.nativeSends).toHaveLength(1);
    expect(h.webhookSends).toEqual([]);
  });

  it("resolves false and dispatches nothing when Warframe is focused and the focused opt-in is off", async () => {
    h.routes = { native: true, webhook: true };
    h.getStatus = async () => ({ isFocused: true });
    setLegacySwitch(true, false);
    await expect(notifyInGameMessage("Tenno")).resolves.toBe(false);
    expect(h.nativeSends).toEqual([]);
    expect(h.webhookSends).toEqual([]);
  });

  it("resolves true after dispatching when Warframe is not focused", async () => {
    h.routes = { native: true, webhook: true };
    setLegacySwitch(true);
    await expect(notifyInGameMessage("Tenno")).resolves.toBe(true);
    expect(h.nativeSends).toHaveLength(1);
    expect(h.webhookSends.map((send) => send.source)).toEqual(["whisper"]);
  });

  it("resolves false when the focus lookup rejects", async () => {
    h.routes = { native: true, webhook: true };
    h.getStatus = async () => {
      throw new Error("status unavailable");
    };
    setLegacySwitch(true);
    await expect(notifyInGameMessage("Tenno")).resolves.toBe(false);
    expect(h.nativeSends).toEqual([]);
    expect(h.webhookSends).toEqual([]);
  });
});
