import { beforeEach, describe, expect, it, vi } from "vitest";

import { setStatusViaWebSocket } from "../../services/wfmWebSocket";

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

type Handler = (...args: unknown[]) => void;

class FakeSocket {
  handlers = new Map<string, Handler[]>();
  readyState = 0; // WebSocket.CONNECTING
  on(event: string, handler: Handler): this {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
    return this;
  }
  emit(event: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }
  close(): void {
    this.readyState = 3;
  }
  /** What ws does when Cloudflare answers the upgrade with an HTTP status. */
  reject(statusCode: number): { destroyed: boolean } {
    const request = { destroyed: false, destroy: () => (request.destroyed = true) };
    this.emit("unexpected-response", request, { statusCode, resume: vi.fn() });
    return request;
  }
  /** A full successful status change. */
  accept(): void {
    this.readyState = 1;
    this.emit("open");
    this.emit("message", { route: "@wfm|cmd/auth/signIn:ok", payload: {} });
    this.emit("message", { route: "@wfm|cmd/status/set:ok", payload: { statusUntil: null } });
  }
}

const sockets: FakeSocket[] = [];
let clearance: Record<string, string> = {};
const refreshWfmClearance = vi.fn<() => Promise<boolean>>();

vi.mock("../../services/wfmWebSocketCommon", () => ({
  WFM_WS_TIMEOUT_MS: 15_000,
  createWfmWebSocket: vi.fn(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  }),
  parseWfmWsMessage: (data: unknown) => data,
  sendWfmWsMessage: vi.fn(),
}));

vi.mock("../../services/wfmClient", () => ({
  getWfmClearanceHeaders: () => clearance,
  refreshWfmClearance: () => refreshWfmClearance(),
}));

async function nextSocket(count: number): Promise<FakeSocket> {
  await vi.waitFor(() => expect(sockets).toHaveLength(count));
  return sockets[count - 1];
}

beforeEach(() => {
  sockets.length = 0;
  clearance = { Cookie: "cf_clearance=old" };
  refreshWfmClearance.mockReset();
});

describe("setStatusViaWebSocket when Cloudflare blocks the handshake", () => {
  it("refreshes the clearance once and retries the status change", async () => {
    refreshWfmClearance.mockImplementation(async () => {
      clearance = { Cookie: "cf_clearance=new" };
      return true;
    });
    const pending = setStatusViaWebSocket("token", "online");

    const request = (await nextSocket(1)).reject(403);
    expect(request.destroyed).toBe(true);
    (await nextSocket(2)).accept();

    await expect(pending).resolves.toEqual({ statusUntil: null });
    expect(refreshWfmClearance).toHaveBeenCalledTimes(1);
  });

  it("fails with the 403 when the clearance could not be renewed", async () => {
    refreshWfmClearance.mockResolvedValue(false);
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);

    await expect(pending).rejects.toThrow("Unexpected server response: 403");
    expect(sockets).toHaveLength(1);
  });

  it("does not retry without a cookie when the solve failed and cleared the clearance", async () => {
    // The real refresh nulls the clearance before it solves, and a failed
    // solve leaves it empty.
    refreshWfmClearance.mockImplementation(async () => {
      clearance = {};
      return false;
    });
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);

    await expect(pending).rejects.toThrow("Unexpected server response: 403");
    expect(sockets).toHaveLength(1);
  });

  it("retries when the clearance was renewed elsewhere during the refresh cooldown", async () => {
    refreshWfmClearance.mockImplementation(async () => {
      clearance = { Cookie: "cf_clearance=from-listener" };
      return false;
    });
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);
    (await nextSocket(2)).accept();

    await expect(pending).resolves.toEqual({ statusUntil: null });
  });

  it("retries when the refresh succeeded but left a user agent and no cookie", async () => {
    refreshWfmClearance.mockImplementation(async () => {
      clearance = { "User-Agent": "UA-new" };
      return true;
    });
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);
    (await nextSocket(2)).accept();

    await expect(pending).resolves.toEqual({ statusUntil: null });
    expect(refreshWfmClearance).toHaveBeenCalledTimes(1);
  });

  it("retries only once when the fresh clearance is blocked too", async () => {
    refreshWfmClearance.mockResolvedValue(true);
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);
    (await nextSocket(2)).reject(403);

    await expect(pending).rejects.toThrow("Unexpected server response: 403");
    expect(refreshWfmClearance).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
  });

  it("does not refresh the clearance for other handshake failures", async () => {
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(502);

    await expect(pending).rejects.toThrow("Unexpected server response: 502");
    expect(refreshWfmClearance).not.toHaveBeenCalled();
  });

  it("treats a failed refresh as no clearance and reports the 403", async () => {
    refreshWfmClearance.mockImplementation(async () => {
      clearance = {};
      throw new Error("challenge window closed");
    });
    const pending = setStatusViaWebSocket("token", "online");

    (await nextSocket(1)).reject(403);

    await expect(pending).rejects.toThrow("Unexpected server response: 403");
  });
});
