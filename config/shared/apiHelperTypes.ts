import type { PcSpecs } from "./scanProfile";

export type HelperRunReason =
  | "game-not-running"
  | "access-denied"
  | "not-logged-in"
  | "token-not-found"
  | "api-failed"
  | "error";

export interface HelperStatus {
  running: boolean;
  lastRunAt: number | null;
  lastRunOk: boolean | null;
  lastRunReason: HelperRunReason | null;
  inventoryLastModified: number | null;
  /** This PC's RAM and threads, for the scan profile setting's recommendation. */
  pcSpecs?: PcSpecs;
}
