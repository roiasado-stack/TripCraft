import { describe, expect, it } from "vitest";
import {
  failedCallCostUsd,
  modelCallFailure,
  modelCallFailureMessage,
} from "../../supabase/functions/_shared/model-call";
import {
  ASK_MAX_OUTPUT_TOKENS,
  ASK_TOOLS_OVERHEAD_TOKENS,
  askCallCostUsd,
  askHoldUsd,
  askIterationWorstCaseUsd,
  MAX_TOOL_ITERATIONS,
} from "../../supabase/functions/ask/ask-hold";

describe("failedCallCostUsd (#78, eng-security round 3 finding 3)", () => {
  it("keeps the hold when the fetch threw: the aborted request was already billed", () => {
    expect(failedCallCostUsd({ threw: true, worstCaseUsd: 0.34 })).toBeCloseTo(0.34);
  });

  it("logs $0 when Anthropic answered with an HTTP error", () => {
    expect(failedCallCostUsd({ threw: false, worstCaseUsd: 0.34 })).toBe(0);
  });

  it("adds the thrown call's worst case to the usage of the calls that did return (ask)", () => {
    expect(failedCallCostUsd({ threw: true, worstCaseUsd: 0.005, usageCostUsd: 0.002 })).toBeCloseTo(0.007);
    expect(failedCallCostUsd({ threw: false, worstCaseUsd: 0.005, usageCostUsd: 0.002 })).toBeCloseTo(0.002);
  });

  it("never logs a negative or NaN cost", () => {
    expect(failedCallCostUsd({ threw: true, worstCaseUsd: NaN })).toBe(0);
    expect(failedCallCostUsd({ threw: true, worstCaseUsd: -1, usageCostUsd: -1 })).toBe(0);
  });
});

describe("modelCallFailure", () => {
  it("names an AbortSignal.timeout (or abort) a timeout", () => {
    expect(modelCallFailure(new DOMException("The signal timed out", "TimeoutError"))).toBe("timeout");
    expect(modelCallFailure(new DOMException("aborted", "AbortError"))).toBe("timeout");
  });

  it("names anything else a network failure", () => {
    expect(modelCallFailure(new TypeError("error sending request"))).toBe("network");
    expect(modelCallFailure("weird")).toBe("network");
    expect(modelCallFailure(null)).toBe("network");
  });

  it("puts the kind first in the error_message", () => {
    expect(modelCallFailureMessage(new DOMException("The signal timed out", "TimeoutError"))).toMatch(/^timeout: /);
    expect(modelCallFailureMessage(new TypeError("dns"))).toMatch(/^network: /);
    expect(modelCallFailureMessage(new Error("x".repeat(1000))).length).toBeLessThan(220);
  });
});

describe("askIterationWorstCaseUsd", () => {
  it("is the estimated input plus a full ASK_MAX_OUTPUT_TOKENS of output", () => {
    expect(askIterationWorstCaseUsd(10_000)).toBeCloseTo(askCallCostUsd(10_000 + ASK_TOOLS_OVERHEAD_TOKENS, ASK_MAX_OUTPUT_TOKENS));
  });

  it("is one iteration's share of the hold, so the hold still covers a thrown call", () => {
    const chars = 60_000;
    expect(askIterationWorstCaseUsd(chars) * MAX_TOOL_ITERATIONS).toBeCloseTo(askHoldUsd(chars));
  });

  it("treats a bad length as an empty prompt", () => {
    expect(askIterationWorstCaseUsd(NaN)).toBeCloseTo(askCallCostUsd(ASK_TOOLS_OVERHEAD_TOKENS, ASK_MAX_OUTPUT_TOKENS));
  });
});
