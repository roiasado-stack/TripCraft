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
 * `generate`: the scans send files as base64 (4/3 of the file), up to 8 in one
 * voucher/passport request. Anthropic refuses any request over 32 MB, so
 * 8 x 20 MiB (MAX_DOC_BYTES, src/lib/documents.ts) could never go through
 * anyway. 28 MiB keeps one document at the app's own 20 MiB upload limit
 * (~26.7 MiB as base64) scannable, stays under Anthropic's 32 MB, and keeps
 * the worker's memory peak lower than 32 MiB would (the body is held as bytes,
 * then as text, then parsed). A bigger body gets 413, shown as "file too long,
 * split it". Everything else `generate` gets (trip fields, a query, a place id)
 * is a few KB.
 */
export const GENERATE_MAX_BODY_BYTES = 28 * 1024 * 1024;

/**
 * `ask`: a question plus the replayed conversation. The client sends at most
 * the last ASK_MAX_HISTORY turns, each cut to 4,000 characters, and a question
 * of at most 4,000 (src/lib/ai.ts, _shared/prompt-limits.ts): 13 x 4,000
 * Hebrew characters is ~104 KB as UTF-8. 128 KiB fits that and nothing much
 * bigger (#78 phase 3; was 1 MiB).
 */
export const ASK_MAX_BODY_BYTES = 128 * 1024;

/**
 * `demo-request`: six short form fields, cut server-side to 724 characters in
 * all (at most ~2.2 KB as UTF-8 Hebrew). 64 KiB is ample for any real form.
 */
export const DEMO_REQUEST_MAX_BODY_BYTES = 64 * 1024;

export type CappedJson =
  /** `bytes`: the body's size as read, for a cap that depends on what the body says (generate's kinds). */
  | { ok: true; value: unknown; bytes: number }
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
  // Drop the chunks now: otherwise the body sits in memory twice while it is decoded and parsed.
  chunks.length = 0;
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)), bytes: total };
  } catch {
    return { ok: false, error: "bad_json" };
  }
}
