/**
 * The Shabbat times an itinerary call plans around (#127): the same geocode + Hebcal lookup, and
 * the same kosher_cache rows, as the itinerary screen's candle-lighting row (ask/kosher.ts).
 * Kept apart from shabbat.ts so the browser bundle, which imports that file, never pulls this in.
 */

import { geocodeDestination, shabbatTimes } from "../ask/kosher.ts";
import { type ShabbatPlan, estimatedShabbatDays } from "./shabbat.ts";

/**
 * No paid translation from inside an itinerary run: a held sub-call would replace the run's own
 * cost hold (one reservation slot per request). Throwing also keeps geocodeDestination from
 * caching the Hebrew miss, so the itinerary screen's own lookup (which can translate) still runs.
 * A destination only a translation can place, and not yet cached by that screen, gets the estimate.
 */
async function noTranslation(): Promise<string> {
  throw new Error("no translation inside generate");
}

/** Never wait longer than this for geocode + Hebcal before planning with the estimate. */
export const SHABBAT_LOOKUP_TIMEOUT_MS = 10_000;

/**
 * Real times for the trip (the same geocode + Hebcal cache the itinerary screen reads), or the
 * estimate when they can't be had within SHABBAT_LOOKUP_TIMEOUT_MS. Never throws.
 */
export async function loadShabbatPlan(
  // deno-lint-ignore no-explicit-any
  db: any,
  destination: string,
  startDate: string | null,
  endDate: string | null,
): Promise<ShabbatPlan> {
  const estimate = (): ShabbatPlan => ({ days: estimatedShabbatDays(startDate, endDate), estimated: true });
  if (!startDate || !endDate) return estimate();
  const lookup = async (): Promise<ShabbatPlan | null> => {
    const geo = await geocodeDestination(db, destination, noTranslation);
    if (!geo.point) return null;
    const info = await shabbatTimes(db, geo.point.lat, geo.point.lng, startDate, endDate);
    return info ? { days: info.days, estimated: false } : null;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), SHABBAT_LOOKUP_TIMEOUT_MS);
    });
    return (await Promise.race([lookup(), timeout])) ?? estimate();
  } catch (e) {
    console.error("shabbat lookup failed", e);
    return estimate();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
