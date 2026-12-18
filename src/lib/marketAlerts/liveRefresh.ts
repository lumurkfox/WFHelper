interface LiveAlertState<H, S> {
  hits: H | null;
  status: S | null;
  /** Rejection reasons of the reads that failed; empty when both succeeded. */
  failures: unknown[];
}

/** Reads hits and status independently, so one failed call keeps the other's data.
 *  A null field means that read failed and the caller keeps what it has. */
export async function readLiveAlertState<H, S>(
  readHits: () => Promise<H>,
  readStatus: () => Promise<S>,
): Promise<LiveAlertState<H, S>> {
  const [hitsResult, statusResult] = await Promise.allSettled([readHits(), readStatus()]);
  const failures: unknown[] = [];
  if (hitsResult.status === "rejected") failures.push(hitsResult.reason);
  if (statusResult.status === "rejected") failures.push(statusResult.reason);
  return {
    hits: hitsResult.status === "fulfilled" ? hitsResult.value : null,
    status: statusResult.status === "fulfilled" ? statusResult.value : null,
    failures,
  };
}

export interface RefreshState {
  failed: boolean;
}

/** Folds one live read into the failure streak: only the first failure of a streak
 *  asks to be reported, and the next clean read clears it. */
export function nextRefreshState(
  prev: RefreshState,
  result: { failures: readonly unknown[] },
): { state: RefreshState; shouldReport: boolean } {
  const failed = result.failures.length > 0;
  return { state: { failed }, shouldReport: failed && !prev.failed };
}
