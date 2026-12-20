import { describe, expect, it } from "vitest";
import { GENERATE_KINDS } from "../../supabase/functions/generate/kinds";
import {
  callCostUsd,
  IMAGE_MAX_INPUT_TOKENS,
  initialHoldUsd,
  PAID_CALL_WORST_CASE,
  SCAN_PROMPT_MAX_INPUT_TOKENS,
  scanHoldUsd,
} from "../../supabase/functions/generate/cost-hold";
import { MAX_INPUT_TOKENS } from "../../supabase/functions/generate/agenda-length";
import {
  ASK_MAX_OUTPUT_TOKENS,
  ASK_TOOLS_OVERHEAD_TOKENS,
  askCallCostUsd,
  askHoldUsd,
  MAX_TOOL_ITERATIONS,
} from "../../supabase/functions/ask/ask-hold";
import { ASK_MAX_MESSAGE_CHARS } from "./ai";

// The rule (#78): every paid AI call holds, before the caps are read, at least the most it can
// cost. A hold below the worst case let one account outspend the daily caps with parallel bursts;
// security review found it one route at a time over three rounds. This file checks all routes.

/** Scans may send up to 8 files; photos are never counted. */
const MAX_SCAN_FILES = 8;

describe("every generate kind has a declared worst case", () => {
  it.each(GENERATE_KINDS)("%s is classified in PAID_CALL_WORST_CASE", (kind) => {
    expect(PAID_CALL_WORST_CASE[kind]).toBeDefined();
  });

  it("lists no kind that generate doesn't serve", () => {
    expect(Object.keys(PAID_CALL_WORST_CASE).sort()).toEqual([...GENERATE_KINDS].sort());
  });
});

describe("the hold before each paid generate call covers its worst case", () => {
  for (const kind of GENERATE_KINDS) {
    const wc = PAID_CALL_WORST_CASE[kind];
    if (wc === "google") continue;

    if (!wc.raisedByGuardScan) {
      it(`${kind}: the first hold ≥ worst case`, () => {
        expect(initialHoldUsd(kind)).toBeGreaterThanOrEqual(callCostUsd(wc.inputTokens, wc.outputTokens) - 1e-9);
      });
      continue;
    }

    it(`${kind}: the raised hold ≥ worst case at its counted limit`, () => {
      const limit = MAX_INPUT_TOKENS[kind as keyof typeof MAX_INPUT_TOKENS];
      expect(limit).toBeGreaterThan(0);
      expect(scanHoldUsd(limit, MAX_SCAN_FILES)).toBeGreaterThanOrEqual(callCostUsd(limit, wc.outputTokens) - 1e-9);
    });

    it(`${kind}: the raised hold ≥ worst case for ${MAX_SCAN_FILES} uncounted photos`, () => {
      const input = MAX_SCAN_FILES * IMAGE_MAX_INPUT_TOKENS + SCAN_PROMPT_MAX_INPUT_TOKENS;
      expect(scanHoldUsd(null, MAX_SCAN_FILES)).toBeGreaterThanOrEqual(callCostUsd(input, wc.outputTokens) - 1e-9);
    });
  }
});

describe("the ask hold covers its worst case", () => {
  it("a full question with a long history and snapshot: all tool iterations at full output", () => {
    // 13 replayed turns of 4,000 chars + the question + a 20k-char snapshot, ~1 token per char (worst case).
    const promptChars = 13 * ASK_MAX_MESSAGE_CHARS + ASK_MAX_MESSAGE_CHARS + 20_000;
    const worst =
      MAX_TOOL_ITERATIONS * askCallCostUsd(promptChars + ASK_TOOLS_OVERHEAD_TOKENS, ASK_MAX_OUTPUT_TOKENS);
    expect(askHoldUsd(promptChars)).toBeGreaterThanOrEqual(worst - 1e-9);
  });
});
