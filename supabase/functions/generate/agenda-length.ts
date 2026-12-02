/**
 * Length limit for the itinerary import (kind "agenda"), item #72. A long
 * programme costs many times a normal one and the daily AI cap is shared
 * between an agency's agents, so a file over roughly 20 pages is refused and
 * the agent is asked to split it.
 *
 * We never open the PDF ourselves: parsing a hostile file server-side (pdf-lib,
 * PR #75) could pin the worker and strand the cost hold. Instead the function
 * asks Anthropic's token counter (POST /v1/messages/count_tokens, free, no
 * generation) how long the exact request would be, and this file decides.
 * Pure (no Deno/Node imports): unit-tested from src/lib/generate-agenda-length.test.ts.
 */

/**
 * Input tokens for the whole agenda request (files + our prompt, ~1k).
 * Anthropic bills a PDF page as its text (roughly 1,500-3,000 tokens) plus an
 * image of the page (up to ~1,600). A typical agency programme page - a photo
 * and a few hundred Hebrew words - lands near 3,000, so 60k is about 20 pages.
 * Text-dense pages reach the limit a few pages earlier and photo-only pages a
 * few later; "about 20" is what the message promises. At claude-sonnet-5's
 * $2/MTok that caps the input at ~$0.12 per import.
 */
export const AGENDA_MAX_INPUT_TOKENS = 60_000;

/** How long to wait for the token counter before giving up (fail closed). */
export const AGENDA_COUNT_TIMEOUT_MS = 20_000;

export type AgendaLengthVerdict =
  | { ok: true; tokens: number }
  /** Over the limit: ask for the file to be split. */
  | { ok: false; error: "too_long"; tokens: number | null }
  /** The counter refused the file itself (malformed / unsupported PDF). */
  | { ok: false; error: "file_unreadable"; tokens: null }
  /** The counter was unreachable or failed: refuse for now, a retry may work. */
  | { ok: false; error: "length_check_failed"; tokens: null };

/** Only PDFs are counted: a photo is bounded in size and costs ~1.6k tokens. */
export function needsLengthCheck(files: { media_type: string }[]): boolean {
  return files.some((f) => f.media_type === "application/pdf");
}

/**
 * Turns the token counter's answer into a decision. Fails CLOSED: anything
 * other than a readable count under the limit refuses the import before the
 * paid generation call, because failing open would let any long file through
 * whenever the counter hiccups - the exact cost this limit exists to stop.
 *
 * `status` is the HTTP status (null when the request never completed: network
 * error, timeout); `body` the parsed JSON body (null when unreadable).
 */
export function agendaLengthVerdict(status: number | null, body: unknown): AgendaLengthVerdict {
  if (status === 413) return { ok: false, error: "too_long", tokens: null };
  if (status === 400 || status === 422) return { ok: false, error: "file_unreadable", tokens: null };
  if (status !== 200) return { ok: false, error: "length_check_failed", tokens: null };
  const tokens = (body as { input_tokens?: unknown } | null)?.input_tokens;
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) {
    return { ok: false, error: "length_check_failed", tokens: null };
  }
  if (tokens > AGENDA_MAX_INPUT_TOKENS) return { ok: false, error: "too_long", tokens };
  return { ok: true, tokens };
}
