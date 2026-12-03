import { describe, expect, it } from "vitest";
import {
  IMAGE_MAX_INPUT_TOKENS,
  MAX_LENGTH_REFUSALS,
  MAX_TOKENS,
  PAID_CALL_TIMEOUT_MS,
  PRICE_PER_MTOK_INPUT_USD,
  PRICE_PER_MTOK_OUTPUT_USD,
  REFUSAL_WINDOW_MS,
  callCostUsd,
  initialHoldUsd,
  isLengthRefusal,
  scanHoldUsd,
  tooManyLengthRefusals,
} from "../../supabase/functions/generate/cost-hold";
import { MAX_INPUT_TOKENS } from "../../supabase/functions/generate/agenda-length";
import { DAILY_CAP_USD, PRIVATE_APP_DAILY_CAP_USD } from "../../supabase/functions/_shared/ai-caps";

describe("callCostUsd", () => {
  it("prices claude-sonnet-5 at $2/M input and $10/M output", () => {
    expect(PRICE_PER_MTOK_INPUT_USD).toBe(2);
    expect(PRICE_PER_MTOK_OUTPUT_USD).toBe(10);
    expect(callCostUsd(1_000_000, 0)).toBeCloseTo(2);
    expect(callCostUsd(0, 1_000_000)).toBeCloseTo(10);
    expect(callCostUsd(0, 0)).toBe(0);
  });
});

describe("initialHoldUsd", () => {
  it("holds the worst case for the uncounted kinds; scans start low and are raised by guardScan", () => {
    expect(initialHoldUsd("agenda")).toBe(0.1);
    expect(initialHoldUsd("suggestions")).toBeCloseTo(0.2, 5);
    expect(initialHoldUsd("itinerary")).toBeCloseTo(0.2, 5);
    expect(initialHoldUsd("checklist")).toBeCloseTo(0.2, 5);
    expect(initialHoldUsd("voucher")).toBe(0.03);
    expect(initialHoldUsd("passports")).toBe(0.03);
  });
});

describe("scanHoldUsd (#78 phase 2)", () => {
  it("holds a voucher at its 90k limit at ~$0.34: input plus a full MAX_TOKENS of output", () => {
    const hold = scanHoldUsd(MAX_INPUT_TOKENS.voucher, 1);
    expect(hold).toBeCloseTo(callCostUsd(MAX_INPUT_TOKENS.voucher, MAX_TOKENS));
    expect(hold).toBeCloseTo(0.34);
  });

  it("holds an agenda at its 60k limit at ~$0.28, not the old $0.10", () => {
    expect(scanHoldUsd(MAX_INPUT_TOKENS.agenda, 1)).toBeCloseTo(0.28);
    expect(scanHoldUsd(MAX_INPUT_TOKENS.agenda, 1)).toBeGreaterThan(initialHoldUsd("agenda"));
  });

  it("holds the worst case for uncounted photos: ~$0.20 for 8", () => {
    const hold = scanHoldUsd(null, 8);
    expect(hold).toBeGreaterThanOrEqual(callCostUsd(8 * IMAGE_MAX_INPUT_TOKENS, MAX_TOKENS));
    expect(hold).toBeCloseTo(0.2, 1);
    expect(hold).toBeGreaterThan(initialHoldUsd("passports"));
  });

  it("grows with the photo count and never holds less than a full output", () => {
    expect(scanHoldUsd(null, 1)).toBeLessThan(scanHoldUsd(null, 8));
    expect(scanHoldUsd(null, 0)).toBeGreaterThanOrEqual(callCostUsd(0, MAX_TOKENS));
  });

  it("falls back to the photo worst case for an unusable count", () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(scanHoldUsd(bad, 3)).toBe(scanHoldUsd(null, 3));
    }
  });

  it("never holds more than any kind can cost at its limit", () => {
    const worst = Math.max(
      ...Object.values(MAX_INPUT_TOKENS).map((t) => scanHoldUsd(t, 8)),
      scanHoldUsd(null, 8),
    );
    expect(worst).toBeLessThan(0.35);
  });

  it("leaves a normal user room for several scans: the first ones of the day are not refused", () => {
    const biggest = scanHoldUsd(MAX_INPUT_TOKENS.voucher, 8);
    // The caps compare spend (holds included) with >=, so a fresh day passes with this much left over.
    expect(biggest * 5).toBeLessThan(DAILY_CAP_USD);
    expect(biggest).toBeLessThan(PRIVATE_APP_DAILY_CAP_USD);
  });
});

describe("length refusal window (#78 phase 2)", () => {
  it("is more than 5 refusals in 10 minutes", () => {
    expect(MAX_LENGTH_REFUSALS).toBe(5);
    expect(REFUSAL_WINDOW_MS).toBe(10 * 60 * 1000);
  });

  it("reads the rows guardScan logs for too_long and file_unreadable only", () => {
    expect(isLengthRefusal("too_long: status=200 tokens=95000")).toBe(true);
    expect(isLengthRefusal("file_unreadable: status=400 tokens=? bad pdf")).toBe(true);
    expect(isLengthRefusal("length_check_failed: status=null tokens=? timeout")).toBe(false);
    expect(isLengthRefusal("cap_after_hold: day tokens=1000 images=1")).toBe(false);
    expect(isLengthRefusal("model_call_failed: TimeoutError")).toBe(false);
    expect(isLengthRefusal("prefix too_long: x")).toBe(false);
    expect(isLengthRefusal(null)).toBe(false);
    expect(isLengthRefusal(undefined)).toBe(false);
  });

  it("allows the 6th scan after 5 refusals and refuses after 6", () => {
    const five = Array.from({ length: 5 }, () => "too_long: status=200 tokens=99999");
    expect(tooManyLengthRefusals(five)).toBe(false);
    expect(tooManyLengthRefusals([...five, "file_unreadable: status=400 tokens=?"])).toBe(true);
  });

  it("does not count other errors toward the limit", () => {
    const rows = [
      ...Array.from({ length: 5 }, () => "too_long: status=200 tokens=99999"),
      "length_check_failed: status=503 tokens=?",
      null,
      "cap_after_hold: day tokens=? images=8",
    ];
    expect(tooManyLengthRefusals(rows)).toBe(false);
  });

  it("refuses nothing on an empty history", () => {
    expect(tooManyLengthRefusals([])).toBe(false);
  });
});

describe("paid call timeout", () => {
  it("stays under the Edge Function's 150 s wall clock, so it never cuts a call that would have finished", () => {
    expect(PAID_CALL_TIMEOUT_MS).toBeLessThan(150_000);
    expect(PAID_CALL_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });
});
