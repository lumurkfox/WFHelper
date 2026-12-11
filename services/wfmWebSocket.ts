import WebSocket from "ws";

import { normalizeErrorMessage } from "../config/shared/errors";
import type { WfmStatus } from "../config/shared/wfm";
import { withScope } from "./logger";
import { getWfmClearanceHeaders, refreshWfmClearance } from "./wfmClient";
import {
  WFM_WS_TIMEOUT_MS,
  createWfmWebSocket,
  parseWfmWsMessage,
  sendWfmWsMessage,
} from "./wfmWebSocketCommon";

const log = withScope("wfmWebSocket");

/** A handshake Cloudflare turned away; a fresh clearance can let the retry in. */
class WfmHandshakeBlockedError extends Error {}

function clearanceCookie(): string {
  return getWfmClearanceHeaders()["Cookie"] ?? "";
}

/** Set the account status. `durationSeconds` asks WFM to expire it server-side, so
 * the countdown keeps running once we close the socket - or the whole app.
 * A 403 handshake means the Cloudflare clearance went stale: re-solve it once and
 * retry, the way the listener socket recovers, instead of failing until the
 * clearance happens to be renewed elsewhere. */
export async function setStatusViaWebSocket(
  token: string,
  status: WfmStatus,
  durationSeconds: number | null = null,
): Promise<{ statusUntil: string | null }> {
  const usedCookie = clearanceCookie();
  try {
    return await setStatusOnce(token, status, durationSeconds);
  } catch (err) {
    if (!(err instanceof WfmHandshakeBlockedError)) throw err;
    log.warn("[WFMWebSocket] Handshake rejected (403); refreshing Cloudflare clearance");
    // The refresh is rate-limited; a clearance renewed elsewhere since this
    // attempt started is just as good, so retry with that one too. Without a
    // successful refresh, an empty cookie is a solve in progress or failed, never
    // a renewal; a successful solve may legitimately leave no cookie behind.
    const refreshed = await refreshWfmClearance().catch((refreshErr: unknown) => {
      log.warn("[WFMWebSocket] Clearance refresh failed:", normalizeErrorMessage(refreshErr));
      return false;
    });
    const cookie = clearanceCookie();
    if (!refreshed && (!cookie || cookie === usedCookie)) throw err;
    log.info("[WFMWebSocket] Clearance renewed; retrying status change");
    return setStatusOnce(token, status, durationSeconds);
  }
}

function setStatusOnce(
  token: string,
  status: WfmStatus,
  durationSeconds: number | null,
): Promise<{ statusUntil: string | null }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let statusOk = false;
    let statusUntil: string | null = null;
    const socket = createWfmWebSocket({ handshakeTimeout: WFM_WS_TIMEOUT_MS });

    const timer = setTimeout(() => {
      done(new Error("WFM WebSocket timeout"));
    }, WFM_WS_TIMEOUT_MS);

    function closeSocket(): void {
      try {
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close(1000);
        }
      } catch (err) {
        log.warn("[WFMWebSocket] socket.close failed:", normalizeErrorMessage(err));
      }
    }

    function done(err?: Error | null): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeSocket();
      if (err) reject(err);
      else resolve({ statusUntil });
    }

    // With this listener ws no longer raises its own error, so every status
    // settles here; the message matches ws's so the UI's cause matching holds.
    socket.on("unexpected-response", (request, response) => {
      const code = response.statusCode ?? 0;
      response.resume();
      request.destroy();
      const message = `Unexpected server response: ${code}`;
      done(code === 403 ? new WfmHandshakeBlockedError(message) : new Error(message));
    });

    socket.on("open", () => {
      sendWfmWsMessage(socket, "@wfm|cmd/auth/signIn", { token });
    });

    socket.on("message", (data) => {
      const msg = parseWfmWsMessage(data);
      if (!msg) return;

      const route = typeof msg.route === "string" ? msg.route : "";
      log.info("[WFMWebSocket] <-", route);

      if (route.endsWith(":error")) {
        done(new Error(`WFM WS error: ${route} - ${JSON.stringify(msg.payload)}`));
        return;
      }

      if (route.includes("auth/signIn:ok")) {
        sendWfmWsMessage(socket, "@wfm|cmd/status/set", { status, duration: durationSeconds });
        return;
      }

      if (route.includes("status/set:ok")) {
        const until = (msg.payload as { statusUntil?: unknown } | null)?.statusUntil;
        statusUntil = typeof until === "string" ? until : null;
        statusOk = true;
        done(null);
      }
    });

    socket.on("error", (err) => {
      done(err instanceof Error ? err : new Error(normalizeErrorMessage(err)));
    });

    socket.on("close", () => {
      done(statusOk ? null : new Error("WS closed unexpectedly"));
    });
  });
}
