import { get, readable, writable } from "svelte/store";

import { invoke } from "../lib/ipc.js";

/** True on unpackaged builds; gates diagnostic-only UI (dev rail, icon audits). */
let devModeActive = import.meta.env.DEV;

export const devMode = readable(devModeActive, (set) => {
  invoke("getAppRuntimeInfo")
    .then((info) => {
      devModeActive = !info.isPackaged;
      set(devModeActive);
    })
    .catch(() => set(devModeActive));
});

/** The dev audit needs names whose images ended on "?" after every fallback failed. */
export const placeholderIcons = writable<ReadonlySet<string>>(new Set());

export function reportPlaceholderIcon(name: string): void {
  if (!devModeActive) return;
  placeholderIcons.update((set) => (set.has(name) ? set : new Set(set).add(name)));
}

export function clearPlaceholderIcon(name: string): void {
  const current = get(placeholderIcons);
  if (!current.has(name)) return;

  const next = new Set(current);
  next.delete(name);
  placeholderIcons.set(next);
}
