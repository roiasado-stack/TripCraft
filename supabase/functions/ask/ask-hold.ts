/**
 * The cost hold `ask` keeps in agent_runs while a question runs (#78 phase 3).
 *
 * Sized from the prompt actually built (instructions + trip snapshot + replayed history +
 * the question), so a long conversation holds what it can really cost:
 * MAX_TOOL_ITERATIONS model calls, each reading the whole prompt and writing at most
 * ASK_MAX_OUTPUT_TOKENS. Never below ASK_MIN_HOLD_USD, the flat hold used before, so an
 * ordinary question holds exactly what it held before.
 *
 * Pure (no Deno imports): unit-tested from src/lib/prompt-limits.test.ts.
 */

// claude-haiku-5-5 pricing (Anthropic API, prompts up to 100k tokens — ours are
// far below). Update alongside evals/run.ts's copy of the same numbers if
// pricing changes — they're two different runtimes (Deno vs Node) so this
// isn't shared as one constant.
export const PRICE_PER_MTOK_INPUT_USD = 0.1;
export const PRICE_PER_MTOK_OUTPUT_USD = 0.5;

/** Bounds worst-case cost/latency of one question — find_kosher can chain a
 *  couple of times, but the loop must not run indefinitely. */
export const MAX_TOOL_ITERATIONS = 4;
/** max_tokens of each model call in the loop. */
export const ASK_MAX_OUTPUT_TOKENS = 2000;
/** The flat hold before #78 phase 3 (about 4x the measured average question). */
export const ASK_MIN_HOLD_USD = 0.02;

/** What one call with these token counts costs, in USD. */
export function askCallCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * PRICE_PER_MTOK_INPUT_USD + (outputTokens / 1_000_000) * PRICE_PER_MTOK_OUTPUT_USD;
}

/**
 * The hold for a prompt of `promptChars` characters. One token per character is an upper
 * bound for Hebrew and English alike (Hebrew runs about 2-3 characters per token), and the
 * tool definitions plus the find_kosher results a later iteration adds are covered by
 * ASK_TOOLS_OVERHEAD_TOKENS.
 */
export const ASK_TOOLS_OVERHEAD_TOKENS = 4000;
export function askHoldUsd(promptChars: number): number {
  return Math.max(ASK_MIN_HOLD_USD, MAX_TOOL_ITERATIONS * askIterationWorstCaseUsd(promptChars));
}

/**
 * The most one model call of the loop can cost when its prompt (system + conversation so far)
 * is `promptChars` characters: the estimated input (same upper bound as askHoldUsd) plus a full
 * ASK_MAX_OUTPUT_TOKENS of output. Logged for a call whose fetch threw (timeout / network):
 * Anthropic billed it but its usage never came back.
 */
export function askIterationWorstCaseUsd(promptChars: number): number {
  const input = Math.max(0, Number.isFinite(promptChars) ? promptChars : 0) + ASK_TOOLS_OVERHEAD_TOKENS;
  return askCallCostUsd(input, ASK_MAX_OUTPUT_TOKENS);
}
