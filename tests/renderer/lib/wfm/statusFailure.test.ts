import { describe, expect, it } from "vitest";

import en from "../../../../src/i18n/en.json";
import {
  classifyWfmStatusFailure,
  WFM_STATUS_FAILURE_REASON_KEYS,
  WFM_STATUS_FAILURE_TOAST_KEYS,
  type WfmStatusFailureKind,
} from "../../../../src/lib/wfm/statusFailure";

describe("classifyWfmStatusFailure", () => {
  const cases: Array<[string | null, WfmStatusFailureKind]> = [
    ["Couldn't update your warframe.market status: Unexpected server response: 403", "blocked"],
    ["cf-mitigated: challenge", "blocked"],
    ["Unexpected server response: 401", "signedOut"],
    ["Not logged in to Warframe.market.", "signedOut"],
    ['WFM WS error: @wfm|cmd/auth/signIn:error - {"reason":"bad token"}', "signedOut"],
    ["Unexpected server response: 429", "rateLimited"],
    ["WFM WebSocket timeout", "timeout"],
    ["Opening handshake has timed out", "timeout"],
    ["connect ETIMEDOUT 104.26.0.1:443", "timeout"],
    ["getaddrinfo ENOTFOUND ws.warframe.market", "offline"],
    ["connect ECONNREFUSED 127.0.0.1:443", "offline"],
    ["read ECONNRESET", "offline"],
    ["WS closed unexpectedly", "unknown"],
    ["Unexpected server response: 500", "unknown"],
    ["", "unknown"],
    [null, "unknown"],
  ];

  it.each(cases)("%s -> %s", (raw, kind) => {
    expect(classifyWfmStatusFailure(raw)).toBe(kind);
  });

  it("has an English reason and toast for every cause, none showing raw codes", () => {
    const dict = en as Record<string, string>;
    for (const key of [
      ...Object.values(WFM_STATUS_FAILURE_REASON_KEYS),
      ...Object.values(WFM_STATUS_FAILURE_TOAST_KEYS),
    ]) {
      expect(dict[key]).toBeTruthy();
      expect(dict[key]).not.toMatch(/\b\d{3}\b|Unexpected server response/);
    }
  });
});
