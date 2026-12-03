import { describe, expect, it } from "vitest";
import {
  AGENDA_MAX_INPUT_TOKENS,
  MAX_INPUT_TOKENS,
  PASSPORTS_MAX_INPUT_TOKENS,
  VOUCHER_MAX_INPUT_TOKENS,
  agendaLengthVerdict,
  lengthVerdict,
} from "../../supabase/functions/generate/agenda-length";
import { SCAN_TOO_LONG_MESSAGE, aiErrorMessage, scanErrorMessage } from "./ai";

describe("lengthVerdict per kind (#78)", () => {
  it("keeps the agenda limit at 60k and agrees with agendaLengthVerdict", () => {
    expect(MAX_INPUT_TOKENS.agenda).toBe(60_000);
    expect(AGENDA_MAX_INPUT_TOKENS).toBe(60_000);
    for (const n of [AGENDA_MAX_INPUT_TOKENS, AGENDA_MAX_INPUT_TOKENS + 1]) {
      expect(lengthVerdict("agenda", 200, { input_tokens: n })).toEqual(agendaLengthVerdict(200, { input_tokens: n }));
    }
  });

  it("gives long vouchers more room than the agenda", () => {
    expect(VOUCHER_MAX_INPUT_TOKENS).toBeGreaterThan(AGENDA_MAX_INPUT_TOKENS);
    expect(lengthVerdict("voucher", 200, { input_tokens: AGENDA_MAX_INPUT_TOKENS + 1 })).toMatchObject({ ok: true });
  });

  it("accepts a voucher at its limit and refuses one token over", () => {
    expect(lengthVerdict("voucher", 200, { input_tokens: VOUCHER_MAX_INPUT_TOKENS })).toEqual({
      ok: true,
      tokens: VOUCHER_MAX_INPUT_TOKENS,
    });
    expect(lengthVerdict("voucher", 200, { input_tokens: VOUCHER_MAX_INPUT_TOKENS + 1 })).toEqual({
      ok: false,
      error: "too_long",
      tokens: VOUCHER_MAX_INPUT_TOKENS + 1,
    });
  });

  it("accepts passports at their limit and refuses one token over", () => {
    expect(lengthVerdict("passports", 200, { input_tokens: PASSPORTS_MAX_INPUT_TOKENS })).toEqual({
      ok: true,
      tokens: PASSPORTS_MAX_INPUT_TOKENS,
    });
    expect(lengthVerdict("passports", 200, { input_tokens: PASSPORTS_MAX_INPUT_TOKENS + 1 })).toEqual({
      ok: false,
      error: "too_long",
      tokens: PASSPORTS_MAX_INPUT_TOKENS + 1,
    });
  });

  it("fails closed for every kind when the counter errors or times out", () => {
    for (const kind of ["agenda", "voucher", "passports"] as const) {
      for (const status of [null, 500, 502, 503, 529]) {
        expect(lengthVerdict(kind, status, null)).toMatchObject({ ok: false, error: "length_check_failed" });
      }
    }
  });

  it("treats the counter's 413 as too long and its 400 as unreadable for every kind", () => {
    for (const kind of ["agenda", "voucher", "passports"] as const) {
      expect(lengthVerdict(kind, 413, "request_too_large")).toMatchObject({ ok: false, error: "too_long" });
      expect(lengthVerdict(kind, 400, "invalid pdf")).toMatchObject({ ok: false, error: "file_unreadable" });
    }
  });
});

describe("scan error messages (#78)", () => {
  it("asks to split or photograph only the relevant pages when a scan is too long or too big", () => {
    expect(SCAN_TOO_LONG_MESSAGE).toBe("הקובץ ארוך מדי — נסו לפצל אותו או לצלם רק את העמודים הרלוונטיים");
    expect(scanErrorMessage("too_long", "x")).toBe(SCAN_TOO_LONG_MESSAGE);
    expect(scanErrorMessage("request_too_large", "x")).toBe(SCAN_TOO_LONG_MESSAGE);
  });

  it("falls back to the shared AI messages for everything else", () => {
    expect(scanErrorMessage("daily_cap_reached", "x")).toBe(aiErrorMessage("daily_cap_reached", "x"));
    expect(scanErrorMessage("length_check_failed", "x")).toContain("נסו שוב");
    expect(scanErrorMessage(undefined, "fallback")).toBe("fallback");
  });

  it("leaves the itinerary import's own too_long message alone", () => {
    expect(aiErrorMessage("too_long", "x")).toContain("20 עמודים");
  });
});
