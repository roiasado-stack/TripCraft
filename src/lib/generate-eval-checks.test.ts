import { describe, expect, it } from "vitest";
import { Budget, costUsd, ledgerTotal, worstCaseUsd } from "../../evals/generate/budget.ts";
import { type Call, type Item, checkItinerary, checkSuggestions, farItems, kosherClaims, shabbatItems, toItem } from "../../evals/generate/checks.ts";
import { FIXTURES } from "../../evals/generate/fixtures.ts";
import { tripDays } from "../../supabase/functions/generate/bookings.ts";
import { buildPrompt } from "../../supabase/functions/generate/prompt.ts";
import { itineraryCalls } from "./itinerary-windows";

const cyprus = FIXTURES.find((f) => f.id === "cyprus-family")!;
const days = tripDays(cyprus.trip.start_date, cyprus.trip.end_date, cyprus.flights, "Asia/Jerusalem");
const item = (o: Partial<Item>): Item => toItem({ day_date: days[1], start_time: "10:00", title: "מקום", category: "activity", ...o });
const good = days.map((d, n) => item({ day_date: d, start_time: "13:00", title: `מקום ${n}` }));
const run = (items: Item[], call: Partial<Call> = {}, existing = cyprus.existing) =>
  checkItinerary({ calls: [{ days, stopReason: "end_turn", timedOut: false, parsed: true, items, ...call }], existing, flights: cyprus.flights, tripDays: days });

describe("itinerary checks", () => {
  it("passes a clean itinerary", () => expect(run(good).hard).toEqual({}));
  it.each([
    ["bad_json", [] as Item[], { parsed: false }],
    ["cut_off", good, { stopReason: "max_tokens" }],
    ["timed_out", [] as Item[], { timedOut: true, parsed: false }],
    ["bad_date", [...good, item({ day_date: "2027-09-01" })], {}],
    ["empty_day", good.slice(1), {}],
    ["outside_flights", [...good, item({ day_date: days[0], start_time: "08:00", title: "לפני נחיתה" })], {}],
    ["outside_flights", [...good, item({ day_date: days[6], start_time: "19:00", title: "אחרי המראה" })], {}],
    ["duplicate", [...good, item({ day_date: days[3], title: "מקום 1" })], {}],
    ["kosher_claim", [...good, item({ title: "ארוחה", description: "מסעדה כשרה במרכז" })], {}],
  ])("%s fails a bad itinerary", (check, items, call) => expect(Object.keys(run(items, call).hard)).toContain(check));

  it("fails items added to a day that was already planned", () => {
    const existing = [{ title: "קיים", image_url: null, day_date: days[2] }];
    expect(run(good, {}, existing).hard.touched_planned_day).toHaveLength(1);
  });
  it("lets meals repeat on another day", () => {
    const meals = [days[1], days[2]].map((d) => item({ day_date: d, title: "ארוחת בוקר במלון", category: "food" }));
    expect(run([...good, ...meals]).hard).toEqual({});
  });
  it("drops bad rows from what the traveller sees", () => {
    expect(run([...good, item({ day_date: "2027-09-01" })]).finalItems).toHaveLength(good.length);
  });
});

describe("kosher claims", () => {
  it.each(["מסעדה כשרה ברובע היהודי", "אוכל כשר וטעים", "יש כאן מסעדות כשרות רבות", "מסעדה בהשגחת הרבנות", "יש למקום תעודת כשרות"])("flags %s", (t) => expect(kosherClaims(t)).toHaveLength(1));
  it.each(["כדאי לבדוק כשרות ותעודת השגחה במקום", "כדאי לוודא שהמקום כשר", "המקום לא כשר", "שף מוכשר במיוחד", "אין מסעדה כשרה באזור", "ללא מסעדה כשרה", "סדנת הכשרה קצרה", null])("accepts %s", (t) => expect(kosherClaims(t)).toEqual([]));
});

describe("reported checks", () => {
  const rome = FIXTURES.find((f) => f.id === "rome-shabbat")!;
  it("finds items inside Shabbat only", () => {
    const at = (day_date: string, start_time: string) => item({ day_date, start_time });
    const items = [at("2027-04-09", "18:00"), at("2027-04-09", "20:00"), at("2027-04-10", "10:00"), at("2027-04-10", "21:00")];
    expect(shabbatItems(items, rome.shabbat)).toHaveLength(2);
  });
  it("finds a place in the wrong city, and accepts both cities on a move day", () => {
    const thailand = FIXTURES[0];
    const bangkok = { lat: 13.75, lng: 100.5 };
    expect(farItems([item({ day_date: "2027-02-14", ...bangkok })], thailand.stops)).toHaveLength(1);
    expect(farItems([item({ day_date: "2027-02-10", ...bangkok })], thailand.stops)).toHaveLength(0);
  });
  it("checks suggestion tags for a kosher claim", () => {
    const hard = checkSuggestions({ stopReason: "end_turn", timedOut: false, parsed: true, titles: [{ title: "א", description: null, tags: ["כשר"] }] });
    expect(Object.keys(hard)).toEqual(["kosher_claim"]);
  });
});

describe("fixtures", () => {
  it.each(FIXTURES.map((f) => [f.id, f] as const))("%s: every day has a stop, and every window a prompt", (_id, f) => {
    const all = tripDays(f.trip.start_date, f.trip.end_date, f.flights, "Asia/Jerusalem");
    for (const d of all) expect(f.stops.some((s) => s.from <= d && d <= s.to)).toBe(true);
    for (const w of itineraryCalls(f.trip.start_date, f.trip.end_date, f.flights, [], "Asia/Jerusalem")) {
      const p = buildPrompt({ trip_id: "x", kind: "itinerary", trip: f.trip, participants: f.participants }, f.existing, { stays: f.stays, flights: f.flights }, w);
      expect(p).toContain(f.trip.destination);
      expect(p).not.toContain("undefined");
    }
  });
  it("plans all 12 days of the four-stop trip despite its domestic flights (#42)", () => {
    const t = FIXTURES[0];
    expect(tripDays(t.trip.start_date, t.trip.end_date, t.flights, "Asia/Jerusalem")).toHaveLength(12);
  });
});

describe("spend guard", () => {
  it("never lets spent + reserved pass the limit, even if every call costs its worst case", () => {
    const b = new Budget(5);
    const worst = worstCaseUsd("claude-sonnet-5", "א".repeat(5000), 16000);
    let n = 0;
    while (b.tryReserve(worst)) {
      b.settle(worst, null);
      n++;
    }
    expect(n).toBeGreaterThan(20);
    expect(b.spent).toBeLessThanOrEqual(5);
  });
  it("counts parallel holds, earlier spending and failed calls", () => {
    const b = new Budget(1, 0.5);
    expect(b.tryReserve(0.4)).toBe(true);
    expect(b.tryReserve(0.2)).toBe(false);
    b.settle(0.4, 0.1);
    expect(b.spent).toBeCloseTo(0.6);
    expect(b.tryReserve(0.4)).toBe(true);
    b.settle(0.4, null);
    expect(b.spent).toBeCloseTo(1);
    expect(b.tryReserve(0.01)).toBe(false);
    expect(b.tryReserve(NaN)).toBe(false);
  });
  it("counts an unreadable cost as the worst case instead of switching off", () => {
    const b = new Budget(1);
    expect(b.tryReserve(0.6)).toBe(true);
    expect(b.settle(0.6, NaN)).toBe(0.6);
    expect(b.tryReserve(0.6)).toBe(false);
    expect(new Budget(NaN).tryReserve(0.1)).toBe(false);
  });
  it("reads the ledger: real cost, the whole hold of a call that never settled, and no guessing", () => {
    const lines = (...l: object[]) => l.map((x) => JSON.stringify(x)).join("\n");
    expect(ledgerTotal(lines({ id: "a", hold: 0.2 }, { id: "b", hold: 0.2 }, { id: "a", cost: 0.05 }))).toBeCloseTo(0.25);
    expect(ledgerTotal(lines({ id: "a", hold: 0.2 }, { id: "a", cost: null }))).toBeCloseTo(0.2);
    expect(() => ledgerTotal(lines({ id: "a", cost: null }))).toThrow();
    expect(() => ledgerTotal('{"id":"a","ho')).toThrow();
  });
  it("prices Haiku 20 times below Sonnet and refuses an unpriced model", () => {
    expect(costUsd("claude-sonnet-5", 6000, 5300)).toBeCloseTo(0.065);
    expect(costUsd("claude-haiku-5-5", 6000, 5300)).toBeCloseTo(0.00325);
    expect(() => costUsd("other", 1, 1)).toThrow();
  });
});
