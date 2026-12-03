import { describe, expect, it } from "vitest";
import {
  AGENDA_MAX_INPUT_TOKENS,
  agendaLengthVerdict,
  needsLengthCheck,
} from "../../supabase/functions/generate/agenda-length";
import { aiErrorMessage } from "./ai";

describe("agendaLengthVerdict", () => {
  it("accepts a count at the limit", () => {
    expect(agendaLengthVerdict(200, { input_tokens: AGENDA_MAX_INPUT_TOKENS })).toEqual({
      ok: true,
      tokens: AGENDA_MAX_INPUT_TOKENS,
    });
  });

  it("refuses one token over the limit", () => {
    expect(agendaLengthVerdict(200, { input_tokens: AGENDA_MAX_INPUT_TOKENS + 1 })).toEqual({
      ok: false,
      error: "too_long",
      tokens: AGENDA_MAX_INPUT_TOKENS + 1,
    });
  });

  it("treats a request too large for the counter as too long", () => {
    expect(agendaLengthVerdict(413, "request_too_large")).toMatchObject({ ok: false, error: "too_long" });
  });

  it("reports a file the counter rejects as unreadable", () => {
    expect(agendaLengthVerdict(400, "invalid pdf")).toMatchObject({ ok: false, error: "file_unreadable" });
  });

  it("fails closed when the counter is down, rate-limited or unreachable", () => {
    for (const status of [null, 401, 429, 500, 529]) {
      expect(agendaLengthVerdict(status, null)).toMatchObject({ ok: false, error: "length_check_failed" });
    }
  });

  it("fails closed on a 200 without a usable count", () => {
    for (const body of [null, {}, { input_tokens: "12" }, { input_tokens: 0 }, { input_tokens: Number.NaN }]) {
      expect(agendaLengthVerdict(200, body)).toMatchObject({ ok: false, error: "length_check_failed" });
    }
  });
});

describe("needsLengthCheck", () => {
  it("checks when any file is a PDF", () => {
    expect(needsLengthCheck([{ media_type: "image/jpeg" }, { media_type: "application/pdf" }])).toBe(true);
  });

  it("skips photos only", () => {
    expect(needsLengthCheck([{ media_type: "image/png" }])).toBe(false);
  });
});

describe("agenda length messages", () => {
  it("asks for a long file to be split", () => {
    expect(aiErrorMessage("too_long", "x")).toContain("פצלו אותו");
  });

  it("says a failed check can be retried", () => {
    expect(aiErrorMessage("length_check_failed", "x")).toContain("נסו שוב");
  });

  it("explains an unreadable file", () => {
    expect(aiErrorMessage("file_unreadable", "x")).toContain("PDF");
  });
});
