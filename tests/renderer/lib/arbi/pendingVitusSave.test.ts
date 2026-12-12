import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  VITUS_SAVE_DELAY_MS,
  createPendingVitusSave,
} from "../../../../src/lib/arbi/pendingVitusSave";

describe("createPendingVitusSave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves the latest edit once the wait has passed", () => {
    const save = vi.fn();
    const pending = createPendingVitusSave(save);
    pending.schedule("run-a", 4);
    pending.schedule("run-a", 41);

    vi.advanceTimersByTime(VITUS_SAVE_DELAY_MS - 1);
    expect(save).not.toHaveBeenCalled();
    expect(pending.isPending()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledExactlyOnceWith("run-a", 41);
    expect(pending.isPending()).toBe(false);
  });

  it("flushes a pending edit under the run it was typed for", () => {
    const save = vi.fn();
    const pending = createPendingVitusSave(save);
    pending.schedule("run-a", null);

    pending.flush();
    expect(save).toHaveBeenCalledExactlyOnceWith("run-a", null);

    vi.advanceTimersByTime(VITUS_SAVE_DELAY_MS * 2);
    expect(save).toHaveBeenCalledOnce();
  });

  it("does nothing when flushed with no edit", () => {
    const save = vi.fn();
    createPendingVitusSave(save).flush();
    expect(save).not.toHaveBeenCalled();
  });
});
