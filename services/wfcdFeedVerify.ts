import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { normalizeErrorMessage } from "../config/shared/errors";
import { trimWfcdCategory, type WfcdFeedCategory } from "../config/shared/wfcdCategories";
import { writeFileAtomicSync } from "./atomicFile";

interface VerifyJob {
  category: WfcdFeedCategory;
  hash: string;
  size: number;
  file: string;
}

type VerifyResult =
  | { ok: true; count: number; dropped: number }
  | { ok: false; reason: string; permanent?: true; mismatch?: true };

export function verifyAndStoreWfcdCategory(bytes: ArrayBuffer, job: VerifyJob): VerifyResult {
  if (bytes.byteLength !== job.size) return { ok: false, reason: "Size mismatch", mismatch: true };
  if (createHash("sha256").update(new Uint8Array(bytes)).digest("base64") !== job.hash)
    return { ok: false, reason: "SHA-256 mismatch", mismatch: true };

  let rows: unknown;
  try {
    rows = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (err) {
    return { ok: false, reason: normalizeErrorMessage(err), permanent: true };
  }
  const trimmed = trimWfcdCategory(job.category, rows);
  if (!trimmed) return { ok: false, reason: "Invalid category or row count", permanent: true };

  try {
    fs.mkdirSync(path.dirname(job.file), { recursive: true });
    writeFileAtomicSync(job.file, JSON.stringify(trimmed.rows));
    return { ok: true, count: trimmed.rows.length, dropped: trimmed.dropped };
  } catch (err) {
    return { ok: false, reason: normalizeErrorMessage(err) };
  }
}

export async function runWfcdVerifyWorker(
  bytes: ArrayBuffer,
  job: VerifyJob,
  timeoutMs: number,
): Promise<VerifyResult> {
  let worker: Worker;
  try {
    worker = new Worker(path.join(__dirname, "wfcdFeedWorker.js"), {
      workerData: { bytes, job },
      transferList: [bytes],
    });
  } catch (err) {
    return { ok: false, reason: normalizeErrorMessage(err) };
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<VerifyResult>((resolve) => {
      worker.once("message", resolve);
      worker.once("error", (err) => resolve({ ok: false, reason: normalizeErrorMessage(err) }));
      worker.once("exit", (code) =>
        resolve({ ok: false, reason: `Verifier exited without a result (${code})` }),
      );
      timer = setTimeout(() => resolve({ ok: false, reason: "Verifier timed out" }), timeoutMs);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
