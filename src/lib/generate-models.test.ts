import { describe, expect, it } from "vitest";
import { GENERATE_KINDS } from "../../supabase/functions/generate/kinds";
import { DEFAULT_MODEL, ITINERARY_MODEL, MODEL_PRICES_PER_MTOK, modelFor } from "../../supabase/functions/generate/models";
import { PRICE_PER_MTOK_INPUT_USD, PRICE_PER_MTOK_OUTPUT_USD } from "../../supabase/functions/generate/cost-hold";

describe("modelFor (#146)", () => {
  it("sends itineraries to Sonnet 5.5", () => {
    expect(ITINERARY_MODEL).toBe("claude-sonnet-5-5");
    expect(modelFor("itinerary")).toBe("claude-sonnet-5-5");
  });

  it("keeps every other kind (suggestions, scans) on Sonnet 5", () => {
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5");
    for (const kind of GENERATE_KINDS) {
      if (kind === "itinerary") continue;
      expect(modelFor(kind)).toBe("claude-sonnet-5");
    }
  });

  it("only uses models priced like the cost holds, so no hold falls below the real cost", () => {
    for (const kind of GENERATE_KINDS) {
      const price = MODEL_PRICES_PER_MTOK[modelFor(kind)];
      expect(price, `no price for ${modelFor(kind)}`).toBeDefined();
      expect(price.input).toBeLessThanOrEqual(PRICE_PER_MTOK_INPUT_USD);
      expect(price.output).toBeLessThanOrEqual(PRICE_PER_MTOK_OUTPUT_USD);
    }
  });
});
