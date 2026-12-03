/**
 * What a failed paid model call costs us, for the agent_runs row (#78, eng-security round 3).
 *
 * Two kinds of failure:
 *  - Anthropic answered with an HTTP error (4xx/5xx): nothing was generated, nothing is billed → $0.
 *  - The fetch itself threw (our AbortSignal timeout, or a network error): the request had
 *    already reached Anthropic, which keeps generating and bills it. We can't see the usage, so
 *    the row keeps that call's worst case (generate: the hold; ask: that iteration's estimate).
 *
 * Pure (no Deno imports): unit-tested from src/lib/model-call.test.ts.
 */

/** Header `generate`'s callModel puts on the stand-in Response it returns when fetch threw. */
export const MODEL_CALL_THREW_HEADER = "x-tripcraft-model-call-threw";

export type ModelCallFailure = "timeout" | "network";

/** A thrown fetch error → "timeout" (AbortSignal.timeout / abort) or "network" (anything else). */
export function modelCallFailure(err: unknown): ModelCallFailure {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  return name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
}

/** The error_message for a thrown call: starts with "timeout" or "network". */
export function modelCallFailureMessage(err: unknown): string {
  return `${modelCallFailure(err)}: ${String(err).slice(0, 200)}`;
}

/**
 * The cost to log for a call (or a run of calls): what the usage says was billed, plus, when the
 * last fetch threw, that call's worst case - it was billed but its usage never reached us.
 */
export function failedCallCostUsd(fields: { threw: boolean; worstCaseUsd: number; usageCostUsd?: number }): number {
  const usage = Number.isFinite(fields.usageCostUsd) ? Math.max(0, fields.usageCostUsd ?? 0) : 0;
  const worst = fields.threw && Number.isFinite(fields.worstCaseUsd) ? Math.max(0, fields.worstCaseUsd) : 0;
  return usage + worst;
}
