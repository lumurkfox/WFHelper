import { describe, expect, it } from "vitest";

import { nextRefreshState, readLiveAlertState } from "../../../src/lib/marketAlerts/liveRefresh";

describe("readLiveAlertState", () => {
  it("returns both reads when both succeed", async () => {
    const result = await readLiveAlertState(
      () => Promise.resolve(["hit"]),
      () => Promise.resolve("ok"),
    );

    expect(result).toEqual({ hits: ["hit"], status: "ok", failures: [] });
  });

  it("keeps the hits when the status call fails and returns the reason", async () => {
    const reason = new Error("status down");
    const result = await readLiveAlertState(
      () => Promise.resolve(["hit"]),
      () => Promise.reject(reason),
    );

    expect(result).toEqual({ hits: ["hit"], status: null, failures: [reason] });
  });

  it("reports a failed hits read as null, not as an empty list", async () => {
    const reason = new Error("hits down");
    const result = await readLiveAlertState(
      () => Promise.reject(reason),
      () => Promise.resolve("ok"),
    );

    expect(result).toEqual({ hits: null, status: "ok", failures: [reason] });
  });

  it("returns both reasons when both reads fail", async () => {
    const result = await readLiveAlertState(
      () => Promise.reject(new Error("a")),
      () => Promise.reject(new Error("b")),
    );

    expect(result.hits).toBeNull();
    expect(result.status).toBeNull();
    expect(result.failures).toHaveLength(2);
  });
});

describe("nextRefreshState", () => {
  const ok = { failures: [] };
  const bad = { failures: [new Error("down")] };

  it("stays clear and quiet while reads succeed", () => {
    expect(nextRefreshState({ failed: false }, ok)).toEqual({
      state: { failed: false },
      shouldReport: false,
    });
  });

  it("reports only the first failure of a streak", () => {
    let state = { failed: false };
    const reports: boolean[] = [];
    for (let i = 0; i < 3; i += 1) {
      const next = nextRefreshState(state, bad);
      state = next.state;
      reports.push(next.shouldReport);
    }

    expect(state.failed).toBe(true);
    expect(reports).toEqual([true, false, false]);
  });

  it("clears on recovery and reports a new streak again", () => {
    const failed = nextRefreshState({ failed: false }, bad).state;
    const recovered = nextRefreshState(failed, ok);

    expect(recovered).toEqual({ state: { failed: false }, shouldReport: false });
    expect(nextRefreshState(recovered.state, bad).shouldReport).toBe(true);
  });
});
