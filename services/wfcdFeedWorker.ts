import { parentPort, workerData } from "node:worker_threads";
import { normalizeErrorMessage } from "../config/shared/errors";
import { verifyAndStoreWfcdCategory } from "./wfcdFeedVerify";

try {
  const { text, job } = workerData;
  parentPort?.postMessage(verifyAndStoreWfcdCategory(text, job));
} catch (err) {
  parentPort?.postMessage({ ok: false, reason: normalizeErrorMessage(err) });
}
