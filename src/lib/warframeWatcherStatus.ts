import { writable, type Readable } from "svelte/store";

import type { WarframeWatcherStatus } from "../../config/shared/warframeWatcher.js";

interface WatcherStatusView {
  /** null until the first answer, or when the main process could not give one. */
  running: boolean | null;
  /** Waiting for a freshly started watcher to write its first heartbeat. */
  busy: boolean;
  /** A Restart is in flight, so another would only queue behind it. */
  restarting: boolean;
  /** The last Restart was refused. */
  failed: boolean;
}

interface WatcherStatusDeps {
  getStatus: () => Promise<WarframeWatcherStatus>;
  restart: () => Promise<void>;
}

/** A started watcher takes a second or two to write its first heartbeat. A takeover from
 *  a stuck watcher waits up to 20 s for the lock and 10 s more after stopping it, so the
 *  window runs about 35 s before Settings settles on "Stopped". */
const SETTLE_DELAYS_MS = [1500, 1500, 2000, 3000, 3000, 4000, 4000, 5000, 5000, 6000];
const POLL_MS = 15_000;

export function createWatcherStatus(deps: WatcherStatusDeps): {
  view: Readable<WatcherStatusView>;
  refresh: () => Promise<void>;
  settle: () => Promise<void>;
  restart: () => Promise<void>;
  watch: () => () => void;
} {
  const store = writable<WatcherStatusView>({
    running: null,
    busy: false,
    restarting: false,
    failed: false,
  });
  let current: WatcherStatusView = { running: null, busy: false, restarting: false, failed: false };
  let settling = 0;
  const set = (patch: Partial<WatcherStatusView>): void => {
    current = { ...current, ...patch };
    store.set(current);
  };

  async function refresh(): Promise<void> {
    try {
      const { running } = await deps.getStatus();
      // A watcher seen running means the last Restart no longer matters.
      set(running ? { running, failed: false } : { running });
    } catch {
      set({ running: null });
    }
  }

  async function settle(): Promise<void> {
    settling += 1;
    set({ busy: true });
    try {
      await refresh();
      for (const delay of SETTLE_DELAYS_MS) {
        if (current.running === true) break;
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        await refresh();
      }
    } finally {
      settling -= 1;
      if (settling === 0) set({ busy: false });
    }
  }

  async function restart(): Promise<void> {
    if (current.restarting) return;
    set({ restarting: true, failed: false });
    try {
      await deps.restart();
      await settle();
    } catch {
      set({ failed: true });
      await refresh();
    } finally {
      set({ restarting: false });
    }
  }

  function watch(): () => void {
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }

  return { view: { subscribe: store.subscribe }, refresh, settle, restart, watch };
}
