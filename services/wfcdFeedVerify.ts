import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { normalizeErrorMessage } from "../config/shared/errors";
import { asRecord } from "../config/shared/objectValidation";
import { trimWfcdCategory, type WfcdFeedCategory } from "../config/shared/wfcdCategories";
import { writeFileAtomicSync } from "./atomicFile";

interface VerifyJob {
  category: WfcdFeedCategory;
  hash: string;
  count: number;
  file: string;
}

type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verifyAndStoreWfcdCategory(text: string, job: VerifyJob): VerifyResult {
  try {
    const body = asRecord(JSON.parse(text));
    if (body?.ok !== true) return { ok: false, reason: "Invalid category response" };
    if (body.category !== job.category) return { ok: false, reason: "Category mismatch" };
    if (body.hash !== job.hash) return { ok: false, reason: "Manifest hash mismatch" };
    const rows = body.rows;
    if (!Array.isArray(rows) || rows.length !== job.count) {
      return { ok: false, reason: "Invalid rows or count mismatch" };
    }
    for (const row of rows) {
      const item = asRecord(row);
      if (
        typeof item?.uniqueName !== "string" ||
        !item.uniqueName ||
        typeof item.name !== "string"
      ) {
        return { ok: false, reason: "Invalid row uniqueName or name" };
      }
    }
    if (trimWfcdCategory(job.category, rows)?.dropped !== 0) {
      return { ok: false, reason: "Category outside row limits or dropped rows" };
    }

    // The feed hashes the original rows, including their field order.
    const data = JSON.stringify(rows);
    if (createHash("sha256").update(data).digest("hex") !== job.hash) {
      return { ok: false, reason: "Row SHA-256 mismatch" };
    }
    fs.mkdirSync(path.dirname(job.file), { recursive: true });
    writeFileAtomicSync(job.file, data);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: normalizeErrorMessage(err) };
  }
}

export async function runWfcdVerifyWorker(
  text: string,
  job: VerifyJob,
  timeoutMs: number,
): Promise<VerifyResult> {
  let worker: Worker;
  try {
    worker = new Worker(path.join(__dirname, "wfcdFeedWorker.js"), { workerData: { text, job } });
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
