export function createCoalescedTask(
  run: (reasons: string[]) => void,
  { delayMs, maxWaitMs }: { delayMs: number; maxWaitMs: number },
): { request(reason: string): void; cancel(): void } {
  const reasons = new Set<string>();
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;

  function cancel(): void {
    clearTimeout(delayTimer);
    clearTimeout(maxWaitTimer);
    delayTimer = undefined;
    maxWaitTimer = undefined;
    reasons.clear();
  }

  function flush(): void {
    const pendingReasons = [...reasons];
    cancel();
    run(pendingReasons);
  }

  function request(reason: string): void {
    reasons.add(reason);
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
