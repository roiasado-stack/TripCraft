/**
 * The cost hold `generate` keeps in agent_runs while a paid model call runs (#78 phase 2).
 *
 * The hold is inserted BEFORE the cap check, so requests running in parallel see each other.
 * For the document scans it is then raised to the most the call can cost - the counted input
 * plus a full MAX_TOKENS of output - and the caps are read again before the paid call. Once the
 * call returns, the row is rewritten with the real cost (or turned into a $0 error row).
 *
 * Pure (no Deno imports): unit-tested from src/lib/generate-cost-hold.test.ts.
 */

import type { GenerateKind } from "./kinds.ts";

// claude-sonnet-5 and claude-sonnet-5-5 pricing (Anthropic API) - the same, so one pair
// covers every model in models.ts (generate-models.test.ts checks it).
export const PRICE_PER_MTOK_INPUT_USD = 2.0;
export const PRICE_PER_MTOK_OUTPUT_USD = 10.0;

// Output ceiling for every call. claude-sonnet-5 runs adaptive thinking by
// default and thinking tokens count against max_tokens, so tight caps (the
// old 1500/2000/4000) cut the JSON off mid-answer - agent_runs showed 4 of 7
// itinerary runs and every truncated voucher scan stopping at the cap. Billing
// is per token actually generated, so a high ceiling costs nothing extra.
export const MAX_TOKENS = 16000;

/** What a call with these token counts costs, in USD. */
export function callCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * PRICE_PER_MTOK_INPUT_USD + (outputTokens / 1_000_000) * PRICE_PER_MTOK_OUTPUT_USD;
}

/**
 * The first hold, taken before the caps are read (above the measured averages). The scans
 * raise it with scanHoldUsd once they know how long the request is.
 */
export function initialHoldUsd(kind: string): number {
  if (kind === "agenda") return 0.1;
  // Not counted by guardScan, so the first hold is the whole worst case: the clamped prompt
  // (prompt-limits.ts) plus up to 150 existing itinerary rows stays under ~20k input tokens,
  // plus a full MAX_TOKENS of output - about $0.20. Real calls settle to their actual cost,
  // and the caller's own hold is left out of their personal cap (ai-caps.ts), so this only
  // bounds parallel bursts.
  if (kind === "suggestions" || kind === "itinerary" || kind === "checklist") {
    return callCostUsd(NON_SCAN_MAX_INPUT_TOKENS, MAX_TOKENS);
  }
  // Photo title / geocode translate: a short prompt (~1k tokens) and SHORT_ANSWER_MAX_TOKENS of
  // output, so the hold covers the worst case (~$0.017) without crowding a demo visitor's $0.10.
  if (kind === "photo" || kind === "geocode") return callCostUsd(SHORT_PROMPT_MAX_INPUT_TOKENS, SHORT_ANSWER_MAX_TOKENS);
  // The other scans start low: guardScan raises the hold to scanHoldUsd before the paid call.
  if (kind === "voucher" || kind === "passports") return 0.03;
  // Anything else (a kind added later) holds the full Sonnet worst case, so it can't default low.
  return callCostUsd(NON_SCAN_MAX_INPUT_TOKENS, MAX_TOKENS);
}

/** The photo-title / geocode-translate prompt, with the query clamped to 300 characters. */
export const SHORT_PROMPT_MAX_INPUT_TOKENS = 1_000;

/** Upper bound of a suggestions / itinerary / checklist prompt after clamping (#78 phase 3). */
export const NON_SCAN_MAX_INPUT_TOKENS = 20_000;

/**
 * The photo-title and geocode-translate calls answer in a few words, but the model may think
 * first and thinking counts against max_tokens (tight caps truncated real runs, see MAX_TOKENS),
 * so leave it room: 1,500 tokens still costs at most ~$0.015.
 */
export const SHORT_ANSWER_MAX_TOKENS = 1_500;

/**
 * An uncounted photo (scans count only PDFs): Anthropic scales any image down to about
 * 1.15 megapixels, which is ~1,600 input tokens at most.
 */
export const IMAGE_MAX_INPUT_TOKENS = 1_600;
/** The longest scan prompt (the voucher instructions plus the agenda rules) is ~4k tokens. */
export const SCAN_PROMPT_MAX_INPUT_TOKENS = 5_000;

/**
 * The most one scan call can cost: its input tokens (the counter's exact number, or, for
 * photos only, the worst case for that many photos plus the prompt) and a full MAX_TOKENS of
 * output. 8 photos: (8 x 1,600 + 5,000) x $2/M + 16,000 x $10/M = ~$0.20. A voucher at its 90k
 * limit: ~$0.34.
 */
export function scanHoldUsd(countedInputTokens: number | null, imageCount: number): number {
  const input =
    countedInputTokens !== null && Number.isFinite(countedInputTokens) && countedInputTokens > 0
      ? countedInputTokens
      : Math.max(0, imageCount) * IMAGE_MAX_INPUT_TOKENS + SCAN_PROMPT_MAX_INPUT_TOKENS;
  return callCostUsd(input, MAX_TOKENS);
}

/**
 * The longest a paid model call may run; the error path then turns the hold into a $0 row,
 * so a hung call can't keep its hold until UTC midnight. This alone does not keep a call
 * inside the Edge Function's 150 s wall clock (the limit PR #50 ran into): that clock starts
 * with the request, and a scan spends some of it before the call (body, caps, token count).
 * So the real timeout is min(this, the request's deadline - now) - see _shared/deadline.ts -
 * and a call that would get under a minute is not started.
 */
export const PAID_CALL_TIMEOUT_MS = 140_000;

/** Length refusals a user may collect in REFUSAL_WINDOW_MS before the scans answer 429. */
export const MAX_LENGTH_REFUSALS = 5;
export const REFUSAL_WINDOW_MS = 10 * 60 * 1000;

/** The agent_runs kinds whose refusals count (the length-checked scans). */
export const LENGTH_CHECKED_RUN_KINDS = ["generate_agenda", "generate_voucher", "generate_passports"] as const;

/**
 * A length refusal row as guardScan (generate/index.ts) logs it: error_message starts with "too_long:" or
 * "file_unreadable:". length_check_failed (our counter's own trouble) is not the user's doing.
 */
export function isLengthRefusal(errorMessage: string | null | undefined): boolean {
  return typeof errorMessage === "string" && /^(too_long|file_unreadable):/.test(errorMessage);
}

/**
 * True when the user's recent error rows (their error_message, newest first, from the last
 * REFUSAL_WINDOW_MS) hold more than MAX_LENGTH_REFUSALS length refusals: the next scan is
 * refused before the counter is called.
 */
export function tooManyLengthRefusals(recentErrorMessages: (string | null | undefined)[]): boolean {
  return recentErrorMessages.filter(isLengthRefusal).length > MAX_LENGTH_REFUSALS;
}

/**
 * The most each `generate` kind's paid call can consume, in tokens, after every clamp and length
 * limit. "google" = no Anthropic call (Google Places quota instead). Every kind must be listed:
 * src/lib/cost-hold-coverage.test.ts fails for a kind missing here, and checks that the hold
 * taken before the paid call covers this worst case. That is the check that would have caught
 * #78 in its first round instead of its third - add a kind here before it ships.
 */
export const PAID_CALL_WORST_CASE: Record<
  GenerateKind,
  { inputTokens: number; outputTokens: number; raisedByGuardScan: boolean } | "google"
> = {
  suggestions: { inputTokens: NON_SCAN_MAX_INPUT_TOKENS, outputTokens: MAX_TOKENS, raisedByGuardScan: false },
  itinerary: { inputTokens: NON_SCAN_MAX_INPUT_TOKENS, outputTokens: MAX_TOKENS, raisedByGuardScan: false },
  checklist: { inputTokens: NON_SCAN_MAX_INPUT_TOKENS, outputTokens: MAX_TOKENS, raisedByGuardScan: false },
  photo: { inputTokens: SHORT_PROMPT_MAX_INPUT_TOKENS, outputTokens: SHORT_ANSWER_MAX_TOKENS, raisedByGuardScan: false },
  geocode: { inputTokens: SHORT_PROMPT_MAX_INPUT_TOKENS, outputTokens: SHORT_ANSWER_MAX_TOKENS, raisedByGuardScan: false },
  // Scans: the counted limit (agenda-length.ts MAX_INPUT_TOKENS) is checked in the test.
  voucher: { inputTokens: 0, outputTokens: MAX_TOKENS, raisedByGuardScan: true },
  passports: { inputTokens: 0, outputTokens: MAX_TOKENS, raisedByGuardScan: true },
  agenda: { inputTokens: 0, outputTokens: MAX_TOKENS, raisedByGuardScan: true },
  place_resolve: "google",
  place_photo: "google",
};
