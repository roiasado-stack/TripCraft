import { describe, expect, it } from "vitest";
import { SEASON_RULE, tripMonthsHe } from "../../supabase/functions/generate/season";

describe("tripMonthsHe", () => {
  it("one month when the trip starts and ends in the same month", () => {
    expect(tripMonthsHe("2027-02-14", "2027-02-19")).toBe("פברואר");
  });
  it("a range across months and across the new year", () => {
    expect(tripMonthsHe("2026-12-28", "2027-01-04")).toBe("דצמבר–ינואר");
  });
  it("only the start month when there is no end date", () => {
    expect(tripMonthsHe("2027-08-01", null)).toBe("אוגוסט");
  });
  it("nothing for a missing or malformed start date", () => {
    expect(tripMonthsHe(null, "2027-02-19")).toBe("");
    expect(tripMonthsHe("14/02/2027", null)).toBe("");
    expect(tripMonthsHe("2027-13-01", null)).toBe("");
  });
});

describe("SEASON_RULE", () => {
  it("names water parks as a seasonal example (the February Paphos bug, #86)", () => {
    expect(SEASON_RULE).toContain("פארקי מים");
  });
});
