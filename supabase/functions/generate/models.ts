/**
 * Which Claude model each `generate` call uses (#146).
 *
 * Itineraries moved to claude-sonnet-5-5 after the quality eval (#140, PR #83): 11 runs with no
 * hard failure besides the kosher check, against 7 of 15 for claude-sonnet-5 (duplicates, an
 * item outside the flights). Every other kind - suggestions and the document scans, which run at
 * effort low/medium, recalibrated on 5.5 - stays on claude-sonnet-5 until it is measured too.
 * Rollback: point ITINERARY_MODEL back at DEFAULT_MODEL.
 *
 * Pure (no Deno imports): unit-tested from src/lib/generate-models.test.ts.
 */

import type { GenerateKind } from "./kinds.ts";

export const DEFAULT_MODEL = "claude-sonnet-5";
export const ITINERARY_MODEL = "claude-sonnet-5-5";

/**
 * Per-million-token prices (USD) of every model above. The cost holds and the settled cost are
 * computed with the single price pair in cost-hold.ts, so a model may only be added here if it
 * costs the same - generate-models.test.ts fails otherwise.
 */
export const MODEL_PRICES_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5": { input: 2.0, output: 10.0 },
  "claude-sonnet-5-5": { input: 2.0, output: 10.0 },
};

/** The model a paid call of this kind is sent to. */
export function modelFor(kind: GenerateKind): string {
  return kind === "itinerary" ? ITINERARY_MODEL : DEFAULT_MODEL;
}
