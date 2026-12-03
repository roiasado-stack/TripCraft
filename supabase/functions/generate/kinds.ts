/**
 * The request kinds `generate` serves. Anything else is refused with 400 `bad_kind` before any
 * cost hold or model call (#78, eng-security round 3): an unknown kind used to take a small hold
 * and then fall through buildPrompt to the checklist prompt with a full MAX_TOKENS of output.
 *
 * Pure (no Deno imports): unit-tested from src/lib/generate-kinds.test.ts.
 */
export const GENERATE_KINDS = [
  "suggestions",
  "itinerary",
  "checklist",
  "passports",
  "photo",
  "geocode",
  "voucher",
  "agenda",
  "place_resolve",
  "place_photo",
] as const;

export type GenerateKind = (typeof GENERATE_KINDS)[number];

/** True only for an exact, known kind string. */
export function isGenerateKind(kind: unknown): kind is GenerateKind {
  return typeof kind === "string" && (GENERATE_KINDS as readonly string[]).includes(kind);
}
