/**
 * A per-request deadline for paid model calls (#78 phase 3), shared by `generate` and `ask`.
 *
 * The Edge Function's wall clock (150 s) runs from the start of the request, not from the
 * paid call: a scan first reads its body, checks the caps and counts its tokens. A fixed
 * timeout on the paid call alone could therefore outlive the worker, which would then be
 * killed with the hold still at its estimate and no row written. So each request gets a
 * deadline a little inside the wall clock, every paid call is cut off at that deadline (or
 * at its own maximum, whichever comes first), and a call that would have less than
 * MIN_PAID_CALL_MS is not started at all: the request answers 503 and the hold becomes $0.
 *
 * Pure (no Deno imports): unit-tested from src/lib/prompt-limits.test.ts.
 */

/** From the start of the request; 5 s inside the 150 s wall clock to write the row and answer. */
export const REQUEST_DEADLINE_MS = 145_000;
/** A paid call given less than this is not started (a scan routinely takes 20-60 s). */
export const MIN_PAID_CALL_MS = 60_000;

/**
 * How long the next paid call may run: min(maxCallMs, deadline - now), or null when that
 * is under MIN_PAID_CALL_MS (don't start it).
 */
export function paidCallBudgetMs(requestStartMs: number, nowMs: number, maxCallMs: number): number | null {
  const left = requestStartMs + REQUEST_DEADLINE_MS - nowMs;
  const budget = Math.min(maxCallMs, left);
  return budget >= MIN_PAID_CALL_MS ? budget : null;
}
