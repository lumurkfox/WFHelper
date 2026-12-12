export function createCoalescedTask(
  run: (reasons: string[]) => void,
  {
    delayMs,
    maxWaitMs,
    isBusy,
    maxBusyWaitMs = maxWaitMs,
  }: { delayMs: number; maxWaitMs: number; isBusy?: () => boolean; maxBusyWaitMs?: number },
): { request(reason: string): void; cancel(): void } {
  const reasons = new Set<string>();
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  let busyDeadline: number | undefined;

  function cancel(): void {
    clearTimeout(delayTimer);
    clearTimeout(maxWaitTimer);
    delayTimer = undefined;
    maxWaitTimer = undefined;
    busyDeadline = undefined;
    reasons.clear();
  }

  function flush(): void {
    if (isBusy?.()) {
      const now = performance.now();
      busyDeadline ??= now + maxBusyWaitMs;
      const remaining = busyDeadline - now;
      if (remaining > 0) {
        clearTimeout(delayTimer);
        clearTimeout(maxWaitTimer);
        maxWaitTimer = undefined;
        delayTimer = setTimeout(flush, Math.min(delayMs, Math.ceil(remaining)));
        delayTimer.unref?.();
        return;
      }
    }
    const pendingReasons = [...reasons];
    cancel();
    run(pendingReasons);
  }

  function request(reason: string): void {
    reasons.add(reason);
    if (busyDeadline !== undefined) return;
    if (maxWaitTimer === undefined) {
      maxWaitTimer = setTimeout(flush, maxWaitMs);
      maxWaitTimer.unref?.();
    }
    clearTimeout(delayTimer);
    delayTimer = setTimeout(flush, delayMs);
    delayTimer.unref?.();
  }

  return { request, cancel };
}
