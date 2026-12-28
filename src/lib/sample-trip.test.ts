import { describe, expect, it } from "vitest";
import { SAMPLE_TRIP } from "@/lib/sample-trip";
import { isTripPhotoUrl } from "@/lib/photo-url";
import { parseLocalDate } from "@/lib/trip-dates";

const FRIDAY = 5;
const SATURDAY = 6;
const weekday = (day: string) => parseLocalDate(day)!.getDay();

describe("the sample trip", () => {
  it("shows what an agent is promised: agency, both flights, a named hotel with dates, days", () => {
    expect(SAMPLE_TRIP.agency?.name).toContain("לדוגמה");
    expect(SAMPLE_TRIP.flights).toHaveLength(2);
    const [stay] = SAMPLE_TRIP.stays;
    expect(stay.hotel_name).toBeTruthy();
    expect([stay.check_in, stay.check_out]).toEqual([SAMPLE_TRIP.trip.start_date, SAMPLE_TRIP.trip.end_date]);
    expect(stay.map_url).toMatch(/^https:/);
    expect(isTripPhotoUrl(SAMPLE_TRIP.trip.image_url)).toBe(true);
  });

  it("has a plan for every day of the trip and none outside it", () => {
    const days = [...new Set(SAMPLE_TRIP.itinerary.map((i) => i.day_date))].sort();
    expect(days).toEqual(["2027-06-24", "2027-06-25", "2027-06-26", "2027-06-27", "2027-06-28"]);
  });

  it("has no flight or transfer on Friday or Shabbat, and says when Shabbat starts on the Friday", () => {
    for (const f of SAMPLE_TRIP.flights)
      for (const at of [f.depart_local!, f.arrive_local!]) expect([FRIDAY, SATURDAY]).not.toContain(weekday(at.slice(0, 10)));
    const shabbat = SAMPLE_TRIP.itinerary.find((i) => i.title.includes("כניסת שבת"))!;
    expect(weekday(shabbat.day_date)).toBe(FRIDAY);
  });

  it("invents no flight number, guide or recommendation", () => {
    expect(SAMPLE_TRIP.flights.every((f) => f.flight_number === null)).toBe(true);
    expect(SAMPLE_TRIP.trip.guide_name).toBeNull();
    expect(SAMPLE_TRIP.suggestions).toEqual([]);
  });

  it("asks to check a kosher restaurant's certificate instead of promising one", () => {
    const kosher = SAMPLE_TRIP.itinerary.filter((i) => `${i.title} ${i.description}`.includes("כשר"));
    expect(kosher.length).toBeGreaterThan(0);
    for (const i of kosher) expect(i.description).toContain("בדקו שעות פתיחה ותעודה");
  });
});
