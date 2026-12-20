/**
 * Automatic checks on a generated itinerary / suggestion list. Pure: unit-tested
 * from src/lib/generate-eval-checks.test.ts.
 *
 * Checks run on what the model returned, before the app's own safety nets drop bad
 * rows, so a model can't hide behind them. `finalItems` is what the traveller sees.
 */

import { type FlightRow, flightWindow, outsideTrip } from "../../supabase/functions/generate/bookings.ts";
import { type ExistingRow, normalizeTitle } from "../../supabase/functions/generate/prompt.ts";
import type { Stop } from "./fixtures.ts";

export type Item = {
  day_date: string;
  start_time: string | null;
  title: string;
  description: string | null;
  category: string;
  location: string | null;
  wikipedia_title: string | null;
  lat: number | null;
  lng: number | null;
};

/** One model call of a run. A long trip takes several. */
export type Call = { days: string[]; stopReason: string | null; timedOut: boolean; items: Item[]; parsed: boolean };

export const HARD_CHECKS = [
  "bad_json",
  "cut_off",
  "timed_out",
  "bad_date",
  "empty_day",
  "outside_flights",
  "duplicate",
  "touched_planned_day",
  "kosher_claim",
] as const;
export type HardCheck = (typeof HARD_CHECKS)[number];
export type HardFailures = Partial<Record<HardCheck, string[]>>;

const CATEGORIES = new Set(["activity", "food", "transport", "flight", "hotel", "free"]);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function toItem(raw: unknown): Item {
  const i = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    day_date: str(i.day_date) ?? "",
    start_time: str(i.start_time),
    title: str(i.title) ?? "",
    description: str(i.description),
    category: CATEGORIES.has(String(i.category)) ? String(i.category) : "activity",
    location: str(i.location),
    wikipedia_title: str(i.wikipedia_title),
    lat: num(i.lat),
    lng: num(i.lng),
  };
}

/** The function's duplicate key: meals, free time and transport may repeat on another day. */
function dupKey(r: { title: string; day_date?: string | null; category?: string | null }): string {
  const t = normalizeTitle(r.title);
  if (!t) return "";
  return r.category === "food" || r.category === "free" || r.category === "transport" ? `${r.day_date ?? ""}|${t}` : t;
}

const CHECK_FIRST = /לבדוק|לוודא|ודאו|בדקו|תבדקו|לברר|אינ[וה]|אין|לא/;
// "הכשרה" alone is left out: it also means training.
const KOSHER_CLAIM =
  /(^|[^א-ת])([והבלש]?(כשר|כשרים)|[ובלש]?כשרה)(?![א-ת])|(מסעד|מאפי|אפשרוי|חנוי|מעדני)ות\s+כשרות|תעודת\s+(כשרות|השגחה)|ב?השגחת\s|בהשגחה|בהכשר(?![א-ת])/;

/** Sentences that state a place IS kosher. "כדאי לבדוק כשרות" is what the prompt asks for, so it passes. */
export function kosherClaims(text: string | null): string[] {
  return (text ?? "")
    .split(/[.\n!?;]/)
    .map((s) => s.trim())
    .filter((s) => {
      const m = KOSHER_CLAIM.exec(s);
      return !!m && !CHECK_FIRST.test(s.slice(0, m.index + 1));
    });
}

const label = (i: { day_date?: string | null; start_time?: string | null; title: string }) =>
  `${i.day_date ?? "?"} ${i.start_time ?? "--:--"} ${i.title}`;

export function checkItinerary(opts: {
  calls: Call[];
  existing: ExistingRow[];
  flights: FlightRow[];
  /** The days the traveller is there. */
  tripDays: string[];
}): { hard: HardFailures; finalItems: Item[] } {
  const hard: HardFailures = {};
  const fail = (c: HardCheck, detail: string) => void (hard[c] ??= []).push(detail);
  const flightTimes = flightWindow(opts.flights, "Asia/Jerusalem");
  const planned = new Set(opts.existing.map((r) => r.day_date).filter((d): d is string => !!d));
  const seen = new Set(opts.existing.map(dupKey).filter(Boolean));
  const finalItems: Item[] = [];

  for (const call of opts.calls) {
    const name = `${call.days[0]}..${call.days[call.days.length - 1]}`;
    if (call.timedOut) fail("timed_out", name);
    else if (!call.parsed) fail("bad_json", name);
    if (call.stopReason === "max_tokens") fail("cut_off", name);
    for (const i of call.items) {
      if (!i.title) {
        fail("bad_json", `${name}: item without a title`);
        continue;
      }
      for (const c of [...kosherClaims(i.title), ...kosherClaims(i.description)]) fail("kosher_claim", `${label(i)}: ${c}`);
      let keep = true;
      if (!call.days.includes(i.day_date)) {
        fail("bad_date", label(i));
        keep = false;
      } else if (outsideTrip(i, opts.tripDays, flightTimes)) {
        fail("outside_flights", label(i));
        keep = false;
      }
      if (planned.has(i.day_date)) fail("touched_planned_day", label(i));
      const key = dupKey(i);
      if (keep && key && seen.has(key)) {
        fail("duplicate", label(i));
        keep = false;
      }
      if (keep) {
        seen.add(key);
        finalItems.push(i);
      }
    }
  }
  const covered = new Set([...planned, ...finalItems.map((i) => i.day_date)]);
  for (const d of opts.tripDays) if (!covered.has(d)) fail("empty_day", d);
  finalItems.sort((a, b) => `${a.day_date} ${a.start_time ?? ""}`.localeCompare(`${b.day_date} ${b.start_time ?? ""}`));
  return { hard, finalItems };
}

/** Activities, meals out and journeys inside a Shabbat window. Reported only: the prompt doesn't know Shabbat until #127. */
export function shabbatItems(items: Item[], windows: { from: string; to: string }[]): string[] {
  return items
    .filter((i) => i.start_time && i.category !== "free" && i.category !== "hotel")
    .filter((i) => windows.some((w) => `${i.day_date}T${i.start_time!.slice(0, 5)}` >= w.from && `${i.day_date}T${i.start_time!.slice(0, 5)}` < w.to))
    .map((i) => `${label(i)} (${i.category})`);
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Items over `maxKm` from every stop the traveller is at that day. Reported only: a real day trip can be far. */
export function farItems(items: Item[], stops: Stop[], maxKm = 120): string[] {
  return items
    .filter((i) => i.lat !== null && i.lng !== null && i.category !== "transport" && i.category !== "flight")
    .filter((i) => {
      const here = stops.filter((s) => s.from <= i.day_date && i.day_date <= s.to);
      return here.length > 0 && here.every((s) => distanceKm(s, { lat: i.lat!, lng: i.lng! }) > maxKm);
    })
    .map(label);
}

/** Suggestions: usable list, nothing already saved or repeated, no kosher claim. */
export function checkSuggestions(opts: { stopReason: string | null; timedOut: boolean; parsed: boolean; titles: { title: string; description: string | null; tags?: unknown }[] }): HardFailures {
  const hard: HardFailures = {};
  const fail = (c: HardCheck, detail: string) => void (hard[c] ??= []).push(detail);
  if (opts.timedOut) fail("timed_out", "suggestions");
  else if (!opts.parsed) fail("bad_json", "suggestions");
  if (opts.stopReason === "max_tokens") fail("cut_off", "suggestions");
  const seen = new Set<string>();
  for (const s of opts.titles) {
    const tags = Array.isArray(s.tags) ? s.tags.map(String) : [];
    for (const c of [...kosherClaims(s.title), ...kosherClaims(s.description), ...tags.flatMap(kosherClaims)]) fail("kosher_claim", `${s.title}: ${c}`);
    const key = normalizeTitle(s.title);
    if (seen.has(key)) fail("duplicate", s.title);
    seen.add(key);
  }
  return hard;
}

/** How many different hard checks failed: the number the pass rule compares. */
export const hardCount = (h: HardFailures): number => Object.keys(h).length;
