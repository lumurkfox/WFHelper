import { isMedianStrategy, type WorkbenchStrategyId } from "./pricingStrategies.js";

export function resolvePostMarketLoadAction(input: {
  strategyId: WorkbenchStrategyId;
  cancelled: boolean;
  closed: boolean;
  inputsValid: boolean;
}): "none" | "apply-live" | "apply-targets" | "load-sales-medians" {
  if (input.closed) return "none";
  if (input.inputsValid && isMedianStrategy(input.strategyId)) {
    return input.cancelled ? "apply-live" : "apply-targets";
  }
  return "load-sales-medians";
}

interface DebouncedRunnerOptions {
  delayMs?: number;
  onPendingChange?: (pending: boolean) => void;
}

export function createApplyGeneration() {
  let generation = 0;

  function current(): () => boolean {
    const snapshot = generation;
    return () => snapshot !== generation;
  }

  return {
    current,
    start(): () => boolean {
      generation += 1;
      return current();
    },
  };
}

/** Runs once after the last schedule, with optional early flush or cancellation. */
export function createDebouncedRunner(run: () => void, options: DebouncedRunnerOptions = {}) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  function schedule(): void {
    const wasPending = timer !== null;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, options.delayMs ?? 300);
    if (!wasPending) options.onPendingChange?.(true);
  }

  function cancel(): void {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    options.onPendingChange?.(false);
  }

  function flush(): void {
    if (timer === null) return;
    cancel();
    run();
  }

  return { schedule, cancel, flush, isPending: () => timer !== null };
}
