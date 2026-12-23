/**
 * What `ask` may store for the public share page (migration 033, approvals #135): the owner
 * switched "להציג זמני שבת" on, and this decides whether the lookup produced times worth
 * publishing. Pure, unit-tested from src/lib/ask-share-shabbat.test.ts.
 */

import { type GeoPoint, MAX_TRIP_DAYS, type ShabbatDay, type ShabbatInfo, WIDE_ADDRESS_TYPES } from "./kosher.ts";

export type ShareShabbatFailure = "no_dates" | "no_place" | "too_wide" | "too_long" | "israel" | "no_shabbat" | "no_times";
export type ShareShabbatVerdict = { ok: true; days: ShabbatDay[] } | { ok: false; reason: ShareShabbatFailure };

// A country or a state is geocoded to its middle, and the times there fit no traveller:
// "ארצות הברית" lands in Kansas, an hour off New York's clock. Same area kinds as
// isTooWide(), but not that function: it also refuses a small country (Malta, Singapore)
// and a wide city (Beijing, 288 km), where one time is right.
const MAX_AREA_SPAN_KM = 150;
// Tokyo is a "province" 2,500 km across (it owns far islands), but its point is the city.
// By name, because Ontario is a "province" of the same size.
const TOKYO = /^(東京都|Tokyo\b)/;

export function tooWideForTimes(point: Pick<GeoPoint, "kind" | "span_km" | "label">): boolean {
  return WIDE_ADDRESS_TYPES.includes(point.kind) && point.span_km > MAX_AREA_SPAN_KM && !TOKYO.test(point.label);
}

/** shabbatTimes() stops after MAX_TRIP_DAYS: the later Shabbatot would be missing without a word. */
function tooLongForTimes(startDate: string, endDate: string): boolean {
  return (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1 > MAX_TRIP_DAYS;
}

export function shareShabbatVerdict(input: {
  startDate: string | null;
  endDate: string | null;
  point: Pick<GeoPoint, "kind" | "span_km" | "label"> | null;
  shabbat: ShabbatInfo | null;
}): ShareShabbatVerdict {
  if (!input.startDate || !input.endDate) return { ok: false, reason: "no_dates" };
  if (!input.point) return { ok: false, reason: "no_place" };
  if (tooWideForTimes(input.point)) return { ok: false, reason: "too_wide" };
  if (tooLongForTimes(input.startDate, input.endDate)) return { ok: false, reason: "too_long" };
  if (!input.shabbat) return { ok: false, reason: "no_times" };
  // By coordinates Hebcal misses the local customs: Jerusalem lights 40 minutes before
  // sunset and would be published 20 minutes late. Not on a public page.
  if (input.shabbat.tzid === "Asia/Jerusalem") return { ok: false, reason: "israel" };
  if (input.shabbat.days.length === 0) return { ok: false, reason: "no_shabbat" };
  // Saturdays are listed even when Hebcal has no times for them (e.g. the far north in summer).
  if (!input.shabbat.days.some((d) => d.candles || d.havdalah)) return { ok: false, reason: "no_times" };
  return {
    ok: true,
    days: input.shabbat.days.map((d) => ({
      date: d.date,
      candles: d.candles,
      havdalah: d.havdalah,
      holiday: d.holiday,
      holiday_en: d.holiday_en ?? null,
      restricted: d.restricted,
    })),
  };
}
