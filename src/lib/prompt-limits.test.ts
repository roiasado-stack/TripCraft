import { describe, expect, it } from "vitest";
import {
  ASK_MAX_MESSAGE_CHARS,
  ASK_MAX_TURN_CHARS,
  GENERATE_NON_SCAN_MAX_BODY_BYTES,
  MAX_PARTICIPANTS,
  MAX_PREFERENCES,
  PARTICIPANT_NAME_MAX_CHARS,
  PREFERENCE_MAX_CHARS,
  TRIP_FIELD_MAX_CHARS,
  askMessageVerdict,
  clampHistory,
  clampParticipants,
  clampTrip,
  generateBodyCap,
} from "../../supabase/functions/_shared/prompt-limits";
import { MIN_PAID_CALL_MS, REQUEST_DEADLINE_MS, paidCallBudgetMs } from "../../supabase/functions/_shared/deadline";
import { GENERATE_MAX_BODY_BYTES } from "../../supabase/functions/_shared/body-limit";
import { PAID_CALL_TIMEOUT_MS } from "../../supabase/functions/generate/cost-hold";
import {
  ASK_MAX_OUTPUT_TOKENS,
  ASK_MIN_HOLD_USD,
  MAX_TOOL_ITERATIONS,
  askCallCostUsd,
  askHoldUsd,
} from "../../supabase/functions/ask/ask-hold";
import {
  ASK_MAX_HISTORY,
  ASK_MAX_MESSAGE_CHARS as CLIENT_MAX_MESSAGE_CHARS,
  ASK_MAX_TURN_CHARS as CLIENT_MAX_TURN_CHARS,
  aiErrorMessage,
  recentHistory,
} from "./ai";

describe("clampTrip", () => {
  it("cuts an oversized destination, trip type and budget to TRIP_FIELD_MAX_CHARS", () => {
    const huge = "א".repeat(1_000_000);
    const t = clampTrip({ destination: huge, trip_type: huge, budget_level: huge, start_date: "2026-11-15", end_date: "2026-11-20" });
    expect(t.destination).toHaveLength(TRIP_FIELD_MAX_CHARS);
    expect(t.trip_type).toHaveLength(TRIP_FIELD_MAX_CHARS);
    expect(t.budget_level).toHaveLength(TRIP_FIELD_MAX_CHARS);
    expect(TRIP_FIELD_MAX_CHARS).toBeLessThanOrEqual(200);
  });

  it("keeps a normal trip exactly as sent", () => {
    const trip = { destination: "רומא, איטליה", trip_type: "family", budget_level: "mid", start_date: "2026-11-15", end_date: "2026-11-20" };
    expect(clampTrip(trip)).toEqual(trip);
    expect(clampTrip({ ...trip, budget_level: null }).budget_level).toBeNull();
  });

  it("drops anything that isn't a day from the dates, and survives a missing trip", () => {
    expect(clampTrip({ start_date: "x".repeat(5000), end_date: 12 })).toMatchObject({ start_date: null, end_date: null });
    expect(clampTrip(undefined)).toEqual({ destination: "", trip_type: "", budget_level: null, start_date: null, end_date: null });
  });
});

describe("clampParticipants", () => {
  it("keeps at most MAX_PARTICIPANTS, each name and preference bounded", () => {
    const many = Array.from({ length: 5000 }, () => ({
      name: "ש".repeat(100_000),
      age: 30,
      age_range: null,
      preferences: Array.from({ length: 500 }, () => "kosher".repeat(1000)),
    }));
    const out = clampParticipants(many);
    expect(out).toHaveLength(MAX_PARTICIPANTS);
    expect(MAX_PARTICIPANTS).toBeLessThanOrEqual(30);
    for (const p of out) {
      expect(p.name).toHaveLength(PARTICIPANT_NAME_MAX_CHARS);
      expect(p.preferences).toHaveLength(MAX_PREFERENCES);
      for (const pref of p.preferences) expect(pref.length).toBeLessThanOrEqual(PREFERENCE_MAX_CHARS);
    }
    expect([PARTICIPANT_NAME_MAX_CHARS, MAX_PREFERENCES, PREFERENCE_MAX_CHARS]).toEqual([120, 10, 50]);
  });

  it("keeps a normal family exactly as sent", () => {
    const family = [
      { name: "רועי", age: 40, age_range: null, preferences: ["kosher"] },
      { name: "נועה", age: null, age_range: "3-5", preferences: [] },
    ];
    expect(clampParticipants(family)).toEqual(family);
  });

  it("drops junk: non-arrays, non-objects, non-string preferences, impossible ages", () => {
    expect(clampParticipants("not a list")).toEqual([]);
    expect(clampParticipants([null, 5, { name: "a", age: -3, preferences: [1, "ok", ""] }])).toEqual([
      { name: "a", age: null, age_range: null, preferences: ["ok"] },
    ]);
  });
});

describe("generateBodyCap", () => {
  it("gives the full cap to the scans only, 64 KiB to every other kind", () => {
    for (const k of ["passports", "voucher", "agenda"]) expect(generateBodyCap(k, GENERATE_MAX_BODY_BYTES)).toBe(GENERATE_MAX_BODY_BYTES);
    for (const k of ["suggestions", "itinerary", "checklist", "photo", "geocode", "place_resolve", undefined, 7]) {
      expect(generateBodyCap(k, GENERATE_MAX_BODY_BYTES)).toBe(GENERATE_NON_SCAN_MAX_BODY_BYTES);
    }
    expect(GENERATE_NON_SCAN_MAX_BODY_BYTES).toBe(64 * 1024);
  });

  it("still fits a normal suggestions body with 30 clamped participants", () => {
    const body = {
      trip_id: "00000000-0000-0000-0000-000000000000",
      kind: "suggestions",
      trip: clampTrip({ destination: "ד".repeat(500), trip_type: "family", budget_level: "mid" }),
      participants: clampParticipants(
        Array.from({ length: 30 }, () => ({ name: "ש".repeat(120), age: 30, preferences: Array(10).fill("פ".repeat(50)) })),
      ),
    };
    expect(new TextEncoder().encode(JSON.stringify(body)).byteLength).toBeLessThan(GENERATE_NON_SCAN_MAX_BODY_BYTES);
  });
});

describe("askMessageVerdict", () => {
  it("refuses a question over 4,000 characters", () => {
    expect(ASK_MAX_MESSAGE_CHARS).toBe(4000);
    expect(askMessageVerdict("א".repeat(4001))).toEqual({ ok: false, error: "message_too_long" });
    expect(askMessageVerdict("א".repeat(1_000_000))).toEqual({ ok: false, error: "message_too_long" });
  });

  it("takes a normal question (and one at the limit) as before, trimmed", () => {
    expect(askMessageVerdict("  מה עושים ביום גשום?  ")).toEqual({ ok: true, message: "מה עושים ביום גשום?" });
    expect(askMessageVerdict("א".repeat(4000)).ok).toBe(true);
  });

  it("still reports an empty question as empty", () => {
    for (const m of [undefined, "", "   ", 42]) expect(askMessageVerdict(m)).toEqual({ ok: false, error: "empty_message" });
  });
});

describe("clampHistory", () => {
  it("cuts every replayed turn to ASK_MAX_TURN_CHARS and keeps the last turns only", () => {
    const turns = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `${i}`.padEnd(50_000, "ת") }));
    const out = clampHistory(turns, 12);
    expect(out).toHaveLength(12);
    expect(out[11].content.startsWith("39")).toBe(true);
    for (const t of out) expect(t.content).toHaveLength(ASK_MAX_TURN_CHARS);
  });

  it("drops bad roles, empty and non-string turns; survives a non-array", () => {
    expect(clampHistory([{ role: "system", content: "x" }, { role: "user", content: " " }, { role: "user", content: 5 }, null, { role: "assistant", content: "ok" }], 12)).toEqual([
      { role: "assistant", content: "ok" },
    ]);
    expect(clampHistory("nope", 12)).toEqual([]);
  });
});

describe("client mirrors the ask limits", () => {
  it("uses the function's message and turn limits", () => {
    expect(CLIENT_MAX_MESSAGE_CHARS).toBe(ASK_MAX_MESSAGE_CHARS);
    expect(CLIENT_MAX_TURN_CHARS).toBe(ASK_MAX_TURN_CHARS);
  });

  it("cuts long answers before sending them back as history", () => {
    const sent = recentHistory([{ role: "assistant", content: "ת".repeat(9000) }]);
    expect(sent[0].content).toHaveLength(ASK_MAX_TURN_CHARS);
    expect(ASK_MAX_HISTORY).toBe(12);
  });

  it("shows the Hebrew message for message_too_long", () => {
    expect(aiErrorMessage("message_too_long", "x")).toBe("ההודעה ארוכה מדי — עד 4,000 תווים");
  });

  it("treats hold_failed and deadline as AI being unavailable, not as an unknown failure", () => {
    expect(aiErrorMessage("hold_failed", "fallback")).toBe(aiErrorMessage("llm_failed", "fallback"));
    expect(aiErrorMessage("deadline", "fallback")).toBe(aiErrorMessage("llm_failed", "fallback"));
  });
});

describe("paidCallBudgetMs", () => {
  const start = 1_000_000;

  it("gives a call at the start of the request the full paid-call timeout", () => {
    expect(paidCallBudgetMs(start, start, PAID_CALL_TIMEOUT_MS)).toBe(PAID_CALL_TIMEOUT_MS);
    expect(PAID_CALL_TIMEOUT_MS).toBeLessThanOrEqual(REQUEST_DEADLINE_MS);
  });

  it("ends a later call at the request's deadline, never past it", () => {
    // A scan that spent 30 s on the token count gets 115 s, not 140.
    expect(paidCallBudgetMs(start, start + 30_000, PAID_CALL_TIMEOUT_MS)).toBe(REQUEST_DEADLINE_MS - 30_000);
    expect(REQUEST_DEADLINE_MS).toBeLessThan(150_000);
  });

  it("refuses to start a call with under a minute left", () => {
    expect(paidCallBudgetMs(start, start + REQUEST_DEADLINE_MS - MIN_PAID_CALL_MS, PAID_CALL_TIMEOUT_MS)).toBe(MIN_PAID_CALL_MS);
    expect(paidCallBudgetMs(start, start + REQUEST_DEADLINE_MS - MIN_PAID_CALL_MS + 1, PAID_CALL_TIMEOUT_MS)).toBeNull();
    expect(paidCallBudgetMs(start, start + 200_000, PAID_CALL_TIMEOUT_MS)).toBeNull();
    expect(MIN_PAID_CALL_MS).toBe(60_000);
  });
});

describe("askHoldUsd", () => {
  it("holds the old flat $0.02 for an ordinary question", () => {
    // A trip snapshot plus instructions (~8k characters), a short history and a question.
    expect(askHoldUsd(8_000 + 2_000 + 300)).toBe(ASK_MIN_HOLD_USD);
    expect(ASK_MIN_HOLD_USD).toBe(0.02);
  });

  it("covers every loop iteration reading a long prompt and writing a full answer", () => {
    const promptChars = 13 * 4000 + 20_000;
    const hold = askHoldUsd(promptChars);
    expect(hold).toBeGreaterThan(ASK_MIN_HOLD_USD);
    expect(hold).toBeGreaterThanOrEqual(MAX_TOOL_ITERATIONS * askCallCostUsd(promptChars, ASK_MAX_OUTPUT_TOKENS));
    // Still a few cents: a long chat can't empty a $0.10 demo day in one question.
    expect(hold).toBeLessThan(0.05);
  });

  it("never goes below the floor for junk input", () => {
    for (const n of [-5, NaN, Infinity]) expect(askHoldUsd(n)).toBe(ASK_MIN_HOLD_USD);
  });
});
