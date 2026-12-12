/** Wait after the last keystroke before the typed Vitus is saved. */
export const VITUS_SAVE_DELAY_MS = 600;

interface PendingVitusSave {
  /** Holds the edit for its run, replacing an earlier one, and restarts the wait. */
  schedule(id: string, value: number | null): void;
  /** Saves the held edit now, under the run it was typed for. */
  flush(): void;
  isPending(): boolean;
}

/** An edit made just before the shown run changes, or the panel closes, must
 * still reach the run it was typed for, so it is kept as a (run id, value) pair. */
export function createPendingVitusSave(
  save: (id: string, value: number | null) => void,
  delayMs: number = VITUS_SAVE_DELAY_MS,
): PendingVitusSave {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { id: string; value: number | null } | null = null;

  function flush(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    const edit = pending;
    pending = null;
    if (edit) save(edit.id, edit.value);
  }

  return {
    schedule(id, value) {
      if (timer) clearTimeout(timer);
      pending = { id, value };
      timer = setTimeout(flush, delayMs);
    },
    flush,
    isPending: () => pending !== null,
  };
}
