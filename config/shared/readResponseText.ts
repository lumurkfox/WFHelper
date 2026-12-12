export async function readResponseText(
  response: Response,
  maxBytes: number,
  options: { truncate?: boolean; allowPartial?: boolean } = {},
): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  await readChunks(
    response,
    maxBytes,
    (chunk) => {
      text += decoder.decode(chunk, { stream: true });
    },
    options,
  );
  return text + decoder.decode();
}

export async function readResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  const size = await readChunks(response, maxBytes, (chunk) => chunks.push(chunk), {});
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function readChunks(
  response: Response,
  maxBytes: number,
  consume: (chunk: Uint8Array) => void,
  options: { truncate?: boolean; allowPartial?: boolean },
): Promise<number> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError("invalid body limit");
  if (!response.body || typeof response.body.getReader !== "function") return 0;
  let total = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    // A locked body also falls back to partial diagnostics when requested.
    reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const room = maxBytes - total;
      if (value.byteLength > room || (options.truncate && value.byteLength === room)) {
        if (options.truncate) consume(value.subarray(0, room));
        await reader.cancel();
        if (!options.truncate) throw new RangeError("response body exceeds limit");
        break;
      }
      total += value.byteLength;
      consume(value);
    }
  } catch (error) {
    // Partial diagnostics preserve the HTTP status that decides the retry.
    if (!options.allowPartial) throw error;
  } finally {
    reader?.releaseLock?.();
  }
  return total;
}
