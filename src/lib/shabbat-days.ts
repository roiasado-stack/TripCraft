import type { ShabbatDay } from "@/lib/types";
import { localDateString, parseLocalDate } from "@/lib/trip-dates";

// Reading Hebcal's per-day Shabbat / yom tov times, for ShabbatRow (the itinerary
// screen and the public share page).

export function shabbatByDate(days: ShabbatDay[] | null | undefined): Map<string, ShabbatDay> {
  return new Map((days ?? []).map((d) => [d.date, d]));
}

/** The yom tov that starts this evening, if tomorrow is one (for erev labels). Null on a restricted day. */
export function eveHoliday(byDate: Map<string, ShabbatDay>, date: string): ShabbatDay | null {
  if (byDate.get(date)?.restricted) return null;
  const next = parseLocalDate(date);
  if (!next) return null;
  next.setDate(next.getDate() + 1);
  const day = byDate.get(localDateString(next));
  return day?.holiday ? day : null;
}

/**
 * How a day's candle time reads:
 *   "by"        an ordinary erev: light by this time.
 *   "flame_by"  a yom tov that falls on Friday: still by this time, before Shabbat, but
 *               from an existing flame.
 *   "flame_after" Shabbat or yom tov going into (another) yom tov: only after dark, so
 *               not before this time, from an existing flame.
 */
export function candleRule(day: Pick<ShabbatDay, "date" | "restricted">): "by" | "flame_by" | "flame_after" {
  if (!day.restricted) return "by";
  return parseLocalDate(day.date)?.getDay() === 5 ? "flame_by" : "flame_after";
}
