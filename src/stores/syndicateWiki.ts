import { get, readonly, writable } from "svelte/store";
import type { SyndicateWikiData } from "../../config/shared/syndicateWikiTypes.js";
import { invoke, on } from "../lib/ipc.js";
import { withBundledArt } from "../lib/syndicates/bundledArt.js";

interface WikiState {
  status: "idle" | "loading" | "ready" | "error";
  data: SyndicateWikiData | null;
  error: string | null;
}

const state = writable<WikiState>({ status: "idle", data: null, error: null });
export const syndicateWiki = readonly(state);

let inFlight: Promise<void> | null = null;
let invalidated = false;

async function pull(): Promise<void> {
  // An update during IPC can invalidate even the first response. Coalesce
  // updates until the outstanding request settles, then fetch the new locale.
  do {
    invalidated = false;
    try {
      const data = await Promise.resolve().then(() => invoke("getSyndicateWiki"));
      if (invalidated) continue;
      inFlight = null;
      state.set({ status: "ready", data: withBundledArt(data), error: null });
    } catch (error) {
      if (invalidated) continue;
      inFlight = null;
      state.set({
        status: "error",
        data: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  } while (invalidated);
}

function load(): Promise<void> {
  inFlight = pull();
  state.set({ status: "loading", data: null, error: null });
  return inFlight;
}

export function ensureSyndicateWiki(): Promise<void> {
  if (inFlight) return inFlight;
  const { status } = get(state);
  if (status === "ready") return Promise.resolve();
  if (status === "idle") {
    on("item-db-updated", () => {
      if (inFlight) invalidated = true;
      else void load();
    });
  }
  return load();
}
