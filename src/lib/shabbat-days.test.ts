import { describe, expect, it } from "vitest";
import type { ShabbatDay } from "@/lib/types";
import { candleRule, eveHoliday, shabbatByDate } from "./shabbat-days";

const day = (date: string, patch: Partial<ShabbatDay> = {}): ShabbatDay => ({
  date, candles: null, havdalah: null, holiday: null, restricted: false, ...patch,
});

// Pesach 2027 in Rome, as Hebcal returns it: yom tov on Thursday and Friday, then Shabbat.
const PESACH = [
  day("2027-04-21", { candles: "19:39" }),
  day("2027-04-22", { candles: "20:43", holiday: "פסח א׳", holiday_en: "Pesach I", restricted: true }),
  day("2027-04-23", { candles: "19:41", holiday: "פסח ב׳", holiday_en: "Pesach II", restricted: true }),
  day("2027-04-24", { havdalah: "20:45", restricted: true }),
];

describe("candleRule", () => {
  it("an ordinary Friday: light by the time", () => {
    expect(candleRule(day("2026-12-18", { candles: "16:21" }))).toBe("by");
  });

  it("yom tov on a Friday: the time is the latest, before Shabbat, not the earliest", () => {
    // The itinerary used to read "לא לפני 19:41" here, which is after Shabbat has started.
    expect(PESACH.map(candleRule)).toEqual(["by", "flame_after", "flame_by", "flame_after"]);
  });

  it("Shabbat going into yom tov: only after dark", () => {
    expect(candleRule(day("2027-06-12", { candles: "21:30", restricted: true }))).toBe("flame_after");
  });
});

describe("eveHoliday", () => {
  const byDate = shabbatByDate(PESACH);
  it("names the yom tov that starts this evening", () => {
    expect(eveHoliday(byDate, "2027-04-21")?.holiday_en).toBe("Pesach I");
  });
  it("is null on yom tov itself, on a plain Friday and at the end of the trip", () => {
    expect(eveHoliday(byDate, "2027-04-22")).toBeNull();
    expect(eveHoliday(shabbatByDate([day("2026-12-18"), day("2026-12-19", { restricted: true })]), "2026-12-18")).toBeNull();
    expect(eveHoliday(byDate, "2027-04-24")).toBeNull();
  });
});

describe("shabbatByDate", () => {
  it("is empty for a payload without times (switch off, or a database before 033)", () => {
    expect(shabbatByDate(undefined).size).toBe(0);
    expect(shabbatByDate(null).size).toBe(0);
  });
});
