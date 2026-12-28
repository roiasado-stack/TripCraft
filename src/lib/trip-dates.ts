// Date logic for trip screens. Trip dates are date-only strings ("2026-11-15")
// and mean the traveller's local calendar day, so they're parsed as local
// dates — `new Date("2026-11-15")` is UTC midnight and lands on the previous
// day anywhere west of Greenwich. `today` is a parameter so the rules are
// testable; callers pass `new Date()`.

/** "2026-11-15" → local midnight of that day; null for empty/invalid. */
export function parseLocalDate(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

/** "2026-11-15" → "15/11/2026", the order Israelis write; "" for empty/invalid. */
export function formatDayMonthYear(value: string | null | undefined): string {
  if (!parseLocalDate(value)) return "";
  const [y, m, d] = value!.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/**
 * A typed date, day first ("16/2/2027", "16.02.2027", "16022027") → "2027-02-16", or null when it
 * isn't a real day. `shortYear` also takes "16/2/27": only when the typing is over, because on the
 * way to 2027 the field passes through "16/2/20".
 */
export function parseDayMonthYear(text: string, { shortYear = false } = {}): string | null {
  const t = text.trim();
  const m = /^(\d{1,2})[/.\-\s]+(\d{1,2})[/.\-\s]+(\d{4}|\d{2})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m || (m[3].length === 2 && !shortYear)) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (year < 1900 || year > 2100) return null;
  const d = new Date(year, month - 1, day);
  // 31/02 rolls over to March: not a date anyone meant.
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return localDateString(d);
}

/**
 * True for a timestamp that carries an offset ("…T21:05:00+00:00", "…Z"): an instant,
 * whose date prefix is the UTC day — not the traveller's. Date-only strings and
 * wall-clock times without an offset ("2026-03-29T00:05:00") are false.
 */
export function isInstant(value: string | null | undefined): boolean {
  return /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(value ?? "");
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Whole calendar days from `today` to `date` (negative in the past). */
export function daysFrom(date: string | null | undefined, today: Date): number | null {
  const d = parseLocalDate(date);
  if (!d) return null;
  return Math.round((d.getTime() - startOfDay(today).getTime()) / 86400000);
}

export type TripPhase = "now" | "upcoming" | "past";

/** Which group a trip belongs in. A trip with no start date is still being planned → upcoming. */
export function tripPhase(
  trip: { start_date: string | null; end_date: string | null },
  today: Date,
): TripPhase {
  const toStart = daysFrom(trip.start_date, today);
  if (toStart === null || toStart > 0) return "upcoming";
  const toEnd = daysFrom(trip.end_date ?? trip.start_date, today) ?? toStart;
  return toEnd >= 0 ? "now" : "past";
}

/** 1 → "יום אחד", 2 → "יומיים", n → "n ימים". */
export function dayCount(n: number): string {
  if (n === 1) return "יום אחד";
  if (n === 2) return "יומיים";
  return `${n} ימים`;
}

/** Countdown to a future day: "היום", "מחר", "בעוד יומיים", "בעוד 12 ימים". */
export function countdownLabel(days: number): string {
  if (days <= 0) return "היום";
  if (days === 1) return "מחר";
  return `בעוד ${dayCount(days)}`;
}

/**
 * Compact Hebrew date range: "15–20 בנוב׳", "28 בנוב׳–3 בדצמ׳". The year shows
 * only when the range isn't entirely in the current year. "" without a start.
 */
export function dateRangeHeb(start: string | null | undefined, end: string | null | undefined, today: Date): string {
  const s = parseLocalDate(start);
  if (!s) return "";
  // An end before the start is a typo in the data — show the start alone.
  const parsedEnd = parseLocalDate(end);
  const e = parsedEnd && parsedEnd >= s ? parsedEnd : s;
  const year = today.getFullYear();
  const withYear = s.getFullYear() !== year || e.getFullYear() !== year;
  const fmt = new Intl.DateTimeFormat("he-IL", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });
  return e.getTime() === s.getTime() ? fmt.format(s) : fmt.formatRange(s, e);
}

/** Inclusive length in days ("2026-11-15" → "2026-11-20" is 6); null without both dates. */
export function tripLength(start: string | null | undefined, end: string | null | undefined): number | null {
  const s = parseLocalDate(start);
  const e = parseLocalDate(end);
  if (!s || !e) return null;
  const n = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  return n > 0 ? n : null;
}

/** The traveller's own calendar day as "YYYY-MM-DD" (not UTC's, which is off near midnight). */
export function localDateString(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Exact age on `onDate` (YYYY-MM-DD, falls back to today) for a YYYY-MM-DD birth date. */
export function ageOn(birth: string, onDate: string): number | null {
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(onDate) ? onDate : localDateString(new Date());
  const [by, bm, bd] = birth.split("-").map(Number);
  const [ry, rm, rd] = ref.split("-").map(Number);
  let age = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}
