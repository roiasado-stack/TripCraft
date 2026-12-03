import { describe, expect, it } from "vitest";
import { GENERATE_KINDS, isGenerateKind } from "../../supabase/functions/generate/kinds";
import { NON_SCAN_MAX_INPUT_TOKENS, MAX_TOKENS, callCostUsd, initialHoldUsd } from "../../supabase/functions/generate/cost-hold";

describe("isGenerateKind (#78, eng-security round 3)", () => {
  it("accepts every kind the app sends", () => {
    // src/lib/ai.ts, the scans (voucher-scan / documents / import) and the photo helpers.
    for (const k of ["suggestions", "itinerary", "checklist", "passports", "voucher", "agenda", "photo", "geocode", "place_resolve", "place_photo"]) {
      expect(isGenerateKind(k)).toBe(true);
    }
    expect(GENERATE_KINDS).toHaveLength(10);
  });

  it("refuses anything else before a hold: unknown, wrong case, padded, non-string", () => {
    for (const k of ["", "summary", "Checklist", " checklist", "checklist ", "generate_checklist", "__proto__", "toString"]) {
      expect(isGenerateKind(k)).toBe(false);
    }
    for (const k of [undefined, null, 1, true, {}, ["checklist"]]) {
      expect(isGenerateKind(k)).toBe(false);
    }
  });
});

describe("initialHoldUsd default", () => {
  it("holds the Sonnet worst case for a kind it doesn't name, never the old $0.03", () => {
    const worst = callCostUsd(NON_SCAN_MAX_INPUT_TOKENS, MAX_TOKENS);
    expect(initialHoldUsd("some_future_kind")).toBeCloseTo(worst, 10);
    expect(initialHoldUsd("some_future_kind")).toBeGreaterThan(0.03);
  });
});
