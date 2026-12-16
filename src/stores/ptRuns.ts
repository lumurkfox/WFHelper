import { get } from "svelte/store";

import { invoke, on } from "../lib/ipc.js";
import { tr } from "../lib/i18n.js";
import { addToast } from "./toasts.js";
import { isPopoutWindow } from "./popout.js";
import { createRunStore } from "./runStore.js";
import type { PtRunRecord } from "../types/ipc.js";

const store = createRunStore<PtRunRecord>({
  fetch: () => invoke("getPtRuns"),
  refetch: () => invoke("refreshPtRuns"),
  subscribeSaved: (onRun) => on("pt-run-saved", onRun),
  removeRun: (id) => invoke("deletePtRun", id),
  removeRunLog: (id) => invoke("deletePtRunLog", id),
});

export const ptRuns = store.runs;
export const ptDiskUsageBytes = store.diskUsageBytes;
export const ptRunsLoaded = store.loaded;

export const loadPtRuns = store.load;
export const refreshPtRuns = store.refresh;
export const subscribePtRunSaved = store.subscribeSaved;

/** A fight joined as a client is not saved, and would otherwise just never show up.
 *  Main sends it to every window; only the main window says so, once. */
export function subscribePtRunSkipped(): () => void {
  if (isPopoutWindow) return () => {};
  return on("pt-run-skipped", () => {
    const t = get(tr);
    addToast({
      level: "info",
      title: t("pt.skipped.title"),
      message: t("pt.skipped.clientMessage"),
      durationMs: 10000,
    });
  });
}
export const deletePtRun = store.remove;
export const deletePtRunLog = store.removeLog;

export async function updatePtTags(id: string, tags: string[]): Promise<void> {
  store.patch(await invoke("setPtRunTags", id, tags));
}

export async function updatePtNotes(id: string, notes: string): Promise<void> {
  store.patch(await invoke("setPtRunNotes", id, notes));
}
