const PRUNE_ABOVE = 64;

interface EchoFilter {
  isEcho(key: string, now: number): boolean;
  clear(): void;
}

/** A key seen again within windowMs of its last sighting is an echo; every sighting counts. */
export function createEchoFilter(windowMs: number): EchoFilter {
  const lastSeen = new Map<string, number>();
  return {
    isEcho(key, now) {
      const previous = lastSeen.get(key);
      lastSeen.set(key, now);
      if (lastSeen.size > PRUNE_ABOVE) {
        for (const [seen, at] of lastSeen) {
          if (now - at >= windowMs) lastSeen.delete(seen);
        }
      }
      return previous !== undefined && now - previous < windowMs;
    },
    clear() {
      lastSeen.clear();
    },
  };
}

/** A file line this many sightings behind a consumed one is never coming; drop it. */
const SEQ_SLACK = 64;
const MAX_PENDING = 1024;
const UPTIME_STAMP = /^\s*\d+\.\d+\s+/;

interface LineReconciler {
  observe(line: string, source: "dbwin" | "file"): boolean;
  clear(): void;
}

function lineIdentity(line: string): string {
  return line.replace(UPTIME_STAMP, "").trim();
}

/**
 * Tells a game line's first sighting from its late EE.log copy. DBWIN is
 * synchronous with the logger and the file lags, so a realtime line queues and the
 * file line consumes the oldest match; no time window, so a 60 s flush still pairs.
 */
export function createLineReconciler(): LineReconciler {
  const bySeq = new Map<number, string>();
  const seqsByText = new Map<string, number[]>();
  let nextSeq = 0;

  function drop(seq: number): void {
    const text = bySeq.get(seq);
    if (text === undefined) return;
    bySeq.delete(seq);
    const seqs = seqsByText.get(text);
    if (!seqs) return;
    const index = seqs.indexOf(seq);
    if (index >= 0) seqs.splice(index, 1);
    if (seqs.length === 0) seqsByText.delete(text);
  }

  function enqueue(text: string): void {
    const seq = nextSeq++;
    bySeq.set(seq, text);
    const seqs = seqsByText.get(text);
    if (seqs) seqs.push(seq);
    else seqsByText.set(text, [seq]);
    while (bySeq.size > MAX_PENDING) {
      drop(bySeq.keys().next().value as number);
    }
  }

  return {
    observe(line, source) {
      if (source === "dbwin") {
        // One DBWIN message can carry several log lines; the file splits them.
        for (const part of line.split(/\r\n|[\n\r]/)) {
          const text = lineIdentity(part);
          if (text) enqueue(text);
        }
        return true;
      }
      const seqs = seqsByText.get(lineIdentity(line));
      const consumed = seqs?.[0];
      if (consumed === undefined) return true;
      drop(consumed);
      for (const seq of bySeq.keys()) {
        if (seq >= consumed - SEQ_SLACK) break;
        drop(seq);
      }
      return false;
    },
    clear() {
      bySeq.clear();
      seqsByText.clear();
    },
  };
}
