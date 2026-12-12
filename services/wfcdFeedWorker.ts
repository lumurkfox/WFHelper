import { parentPort, workerData } from "node:worker_threads";
import { normalizeErrorMessage } from "../config/shared/errors";
import { verifyAndStoreWfcdCategory } from "./wfcdFeedVerify";

try {
  const { bytes, job } = workerData;
  parentPort?.postMessage(verifyAndStoreWfcdCategory(bytes, job));
} catch (err) {
  parentPort?.postMessage({ ok: false, reason: normalizeErrorMessage(err) });
}
