/**
 * Request size cap for the Edge Functions that parse a JSON body (#78).
 *
 * `await req.json()` buffers whatever the caller sends. A giant body could
 * crash the worker, and in `generate` / `ask` that would strand the cost hold
 * in agent_runs until UTC midnight. So each function reads its body through
 * readJsonCapped BEFORE taking any hold: a `Content-Length` over the limit is
 * refused without reading, and the stream itself is counted as it arrives, so
 * a missing or lying `Content-Length` (chunked upload) can't get past it.
 *
 * Pure web APIs only (no Deno imports): unit-tested from src/lib/body-limit.test.ts.
 */

/**
 * `generate`: the scans send files as base64 (4/3 of the file). The largest
 * file the app keeps is MAX_DOC_BYTES = 20 MiB (src/lib/documents.ts), whose
 * base64 is ~26.7 MiB, and up to 8 files go in one voucher/passport request.
 * Anthropic refuses any request over 32 MB, so a body above 32 MiB can never
 * succeed upstream anyway - that is the cap. Everything else `generate` gets
 * (trip fields, a query, a place id) is a few KB.
 */
export const GENERATE_MAX_BODY_BYTES = 32 * 1024 * 1024;

/**
 * `ask`: a question plus the replayed conversation. The client sends at most
 * the last ASK_MAX_HISTORY turns (src/lib/ai.ts; the function uses no more),
 * each an answer of a few KB, so a normal body is under 100 KB. 1 MiB leaves
 * room for a very long pasted question.
 */
export const ASK_MAX_BODY_BYTES = 1024 * 1024;

/**
 * `demo-request`: six short form fields, cut server-side to 724 characters in
 * all (at most ~2.2 KB as UTF-8 Hebrew). 64 KiB is ample for any real form.
 */
export const DEMO_REQUEST_MAX_BODY_BYTES = 64 * 1024;

export type CappedJson =
  | { ok: true; value: unknown }
  /** Over the cap (by header or by the bytes actually sent): answer 413. */
  | { ok: false; error: "request_too_large" }
  /** Within the cap but not JSON. */
  | { ok: false; error: "bad_json" };

/**
 * The declared `Content-Length` against the cap: true when it is over. A
 * missing or unparsable header is not refused here - the streamed count in
 * readJsonCapped decides then.
 */
export function declaredTooLarge(contentLength: string | null, maxBytes: number): boolean {
  if (contentLength === null || !/^\s*\d+\s*$/.test(contentLength)) return false;
  return Number(contentLength) > maxBytes;
}

/**
 * Reads and parses a JSON body of at most `maxBytes`. Stops reading (and
 * cancels the stream) as soon as the count passes the cap, so an oversized
 * body is never held in memory whole.
 */
export async function readJsonCapped(
  req: { headers: Headers; body: ReadableStream<Uint8Array> | null },
  maxBytes: number,
): Promise<CappedJson> {
  if (declaredTooLarge(req.headers.get("content-length"), maxBytes)) return { ok: false, error: "request_too_large" };
  if (!req.body) return { ok: false, error: "bad_json" };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: "request_too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, error: "bad_json" };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, error: "bad_json" };
  }
}
