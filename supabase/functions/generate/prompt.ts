/**
 * The suggestions / itinerary / checklist prompt and the shapes it is built from.
 * Pure (no Deno imports), so evals/generate runs the live prompt, not a copy of it.
 */

import {
  type FlightRow,
  type StayRow,
  itineraryBookingLines,
  partyLine,
  staysLines,
  tripDays,
} from "./bookings.ts";
import { type DayWindow, clipToWindow } from "./day-window.ts";
import type { GenerateKind } from "./kinds.ts";
import { SEASON_RULE, tripMonthsHe } from "./season.ts";
import { type ShabbatPlan, shabbatPromptLines } from "./shabbat.ts";

type Participant = {
  name: string;
  age: number | null;
  age_range: string | null;
  preferences: string[];
};

type PassportImage = { media_type: string; data: string };

export type Body = {
  trip_id: string;
  /** Checked against GENERATE_KINDS (kinds.ts) before anything is held. */
  kind: GenerateKind;
  /** For kind: "place_resolve" — optional location bias (the item's coordinates). */
  lat?: number | null;
  lng?: number | null;
  /** For kind: "place_photo" — a Google place ID stored by an earlier place_resolve. */
  place_id?: string;
  images?: PassportImage[];
  /** For kind: "voucher" — the document category the user picked before uploading, if any.
   *  Narrows/primes classification; the model's own `doc_type` in the response stays authoritative. */
  hint?: "flight" | "hotel" | "car" | "other";
  tune?: string | null;
  /** For kind: "photo" (free-text place, resolved to a Wikipedia article) or kind: "geocode" (place to look up). */
  query?: string;
  /** For kind: "photo": "destination" when `query` is a whole trip destination (city, country,
   *  several places) rather than one venue — the hero photo of the trip screen. */
  scope?: "place" | "destination";
  trip: {
    destination: string;
    trip_type: string;
    budget_level: string | null;
    start_date: string | null;
    end_date: string | null;
  };
  participants: Participant[];
  /** The browser's IANA zone; flight times go into the prompt on that clock (as in `ask`). */
  time_zone?: string;
  /** For kind: "itinerary" — plan only trip days from..to (1 = start_date); validated by parseDayWindow. */
  days?: unknown;
};

/** The trip's stays and flights, read server-side under the caller's RLS. */
export type Bookings = { stays: StayRow[]; flights: FlightRow[] };

const TUNE_HE: Record<string, string> = {
  more_kids: "התאם יותר לילדים — פעילויות ידידותיות למשפחות עם ילדים.",
  calmer: "הפוך את הקצב לרגוע יותר — פחות פעילויות ליום, יותר מנוחה.",
  cheaper: "התמקד באפשרויות זולות או חינמיות, תקציב נמוך.",
  more_active: "הוסף יותר פעילות, ספורט והרפתקאות.",
};

function describeParticipants(list: Participant[]): string {
  if (!list.length) return "לא צוינו משתתפים.";
  return list
    .map((p) => {
      const age = p.age != null ? `גיל ${p.age}` : p.age_range ? `טווח גילאים ${p.age_range}` : "גיל לא ידוע";
      const prefs = p.preferences?.length ? `, מעדיף: ${p.preferences.join(", ")}` : "";
      return `- ${p.name} (${age}${prefs})`;
    })
    .join("\n");
}

/**
 * Title key used to spot the same place twice: drops any parenthetical
 * ("קברי המלכים (Tombs of the Kings)" == "קברי המלכים"), Hebrew niqqud and
 * cantillation, quotes (incl. ״ ׳), other punctuation/symbols (incl. maqaf), lowercases
 * Latin and collapses whitespace. Falls back to the un-stripped form when the
 * whole title was inside parentheses, so it only comes back empty for a title
 * with no letters or digits at all.
 */
export function normalizeTitle(title: string): string {
  const clean = (s: string) =>
    s
      .replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, "")
      // Quotes/gershayim sit inside a word (אונסק״ו == אונסקו) — delete them;
      // any other punctuation or symbol (hyphen, maqaf, comma…) separates words.
      .replace(/["'`\u05F3\u05F4\u2018\u2019\u201C\u201D]/g, "")
      .replace(/[\p{P}\p{S}]/gu, " ")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const s = title.normalize("NFKC");
  return clean(s.replace(/\([^)]*\)/g, " ")) || clean(s);
}

/** What the trip already holds — fed into the prompt so a repeated AI press adds new places. */
export type ExistingRow = {
  title: string;
  image_url: string | null;
  kind?: string | null;
  day_date?: string | null;
  start_time?: string | null;
  category?: string | null;
};

// Shared prompt rule for AI-generated suggestions/itinerary. The title is
// looked up verbatim (wikipediaPhoto) — no search — so a null here means an
// honest "no photo" rather than a photo of some other place.
const WIKIPEDIA_TITLE_RULE =
  `wikipedia_title: הכותרת המדויקת של הערך בוויקיפדיה האנגלית על המקום הספציפי הזה (למשל "Eiffel Tower" או "Tombs of the Kings (Paphos)"), או null. מלא רק אם אתה בטוח שקיים ערך בוויקיפדיה האנגלית בדיוק על המקום הזה. null למסעדות, ארוחות, בתי עסק, מלונות, טיפים, תחבורה, זמן חופשי וכל דבר שאין לו ערך משלו. לעולם אל תחזיר את הערך של העיר, האזור או המדינה שבהם המקום נמצא (לא "Paphos" למסעדה בפאפוס) — במקרה כזה החזר null.`;

// Upper bound on existing titles listed in the prompt (the server-side
// duplicate filter still checks every existing row).
const MAX_EXISTING_IN_PROMPT = 60;
// A long trip is planned window by window, so by its last window the earlier
// ones already hold ~20 items each; all of them have to reach the prompt, or
// the latest days (last in day order, so cut first) get repeated.
const MAX_EXISTING_ITINERARY_IN_PROMPT = 150;

/** Existing rows with duplicate titles collapsed, in the given order, capped for the prompt. */
function uniqueForPrompt(rows: ExistingRow[], limit = MAX_EXISTING_IN_PROMPT): ExistingRow[] {
  const seen = new Set<string>();
  const out: ExistingRow[] = [];
  for (const r of rows) {
    const key = normalizeTitle(r.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

export function buildPrompt(
  body: Body,
  existing: ExistingRow[] = [],
  bookings: Bookings = { stays: [], flights: [] },
  window: DayWindow | null = null,
  // #127: set only when a participant keeps Shabbat; null leaves the prompt exactly as before.
  shabbat: ShabbatPlan | null = null,
): string {
  const { trip, participants, kind, tune } = body;
  // Only the days the traveller is actually there: the trip dates clipped to the flights.
  const allDays = tripDays(trip.start_date, trip.end_date, bookings.flights, body.time_zone);
  // A long trip's itinerary is asked for a few days at a time (day-window.ts).
  const days = clipToWindow(allDays, trip.start_date, window);
  const tuneLine = tune && TUNE_HE[tune] ? `\nכיוונון מיוחד: ${TUNE_HE[tune]}` : "";
  const party = partyLine(participants, trip.trip_type);
  const months = tripMonthsHe(trip.start_date, trip.end_date);

  const context = `יעד: ${trip.destination}
סוג טיול: ${trip.trip_type}
תקציב: ${trip.budget_level ?? "לא צוין"}
תאריכים: ${trip.start_date ?? "?"} עד ${trip.end_date ?? "?"}${allDays.length ? ` (${allDays.length} ימים)` : ""}${months ? `
חודש הטיול: ${months}` : ""}
משתתפים:
${describeParticipants(participants)}${party ? `\n${party}` : ""}${tuneLine}`;

  if (kind === "suggestions") {
    // Place kinds first so the capped list keeps the entries most likely to be re-suggested.
    const saved = uniqueForPrompt([...existing].sort((a, b) => (a.kind === "tip" ? 1 : 0) - (b.kind === "tip" ? 1 : 0)));
    const savedLines = saved.length
      ? `
- כבר שמורים בטיול — אל תציע אותם שוב, וגם לא וריאציות שלהם (אותו מקום בשם אחר, בכתיב אחר או באנגלית). הצע רק מקומות וטיפים חדשים:
${saved.map((r) => r.title).join("; ")}
- אם אין מספיק מקומות חדשים ואמיתיים — החזר פחות פריטים. אל תמציא מקומות ואל תחזור על הקיימים.`
      : "";
    const stays = staysLines(bookings.stays);
    const staysBlock = stays ? `\nלינה (הזמנות):\n${stays}\nפזר את ההמלצות בין הערים שבהן לנים.` : "";
    return `${context}${staysBlock}

צור המלצות מותאמות אישית לטיול הזה. החזר JSON בלבד, ללא טקסט נוסף, במבנה:
{"items":[{"kind":"attraction|restaurant|tip","title":"שם בעברית","description":"תיאור קצר בעברית (1-2 משפטים) כולל למה זה מתאים למשתתפים","tags":["תג1","תג2"],"age_min":0,"age_max":99,"price_level":"low|mid|high","wikipedia_title":"כותרת הערך בוויקיפדיה האנגלית או null","lat":32.0853,"lng":34.7818}]}

דרישות:
- 8 אטרקציות, 6 מסעדות, 4 טיפים מקומיים.
- התאם לגילאים ולהעדפות שצוינו. אם יש ילדים קטנים — הוסף אפשרויות מתאימות.
- ${SEASON_RULE}
- אם צוין כשרות/צמחונות — התייחס לכך במסעדות. לעולם אל תכתוב שמסעדה "כשרה" ואל תוסיף תג "כשר" — אין לך מקור מאומת לכשרות. אפשר לכתוב "כדאי לבדוק כשרות ותעודת השגחה במקום".
- מקומות אמיתיים וידועים ב${trip.destination}. כל הטקסט בעברית.${savedLines}
- ${WIKIPEDIA_TITLE_RULE}
- lat/lng: קואורדינטות עשרוניות משוערות אך אמיתיות של המקום הספציפי, לפי הידע שלך (הערכה טובה מספיקה לסמן על מפה, לא נדרשת דיוק סקר-קרקע). לטיפים כלליים שאינם מקום ספציפי — השמט lat/lng.
- בקיצורים עבריים (כמו חב״ד, אונסק״ו, ארה״ב) כתוב את הגרשיים בתו ״ ולא במירכאות " — מירכאות רגילות שוברות את ה-JSON.`;
  }

  if (kind === "itinerary") {
    const dayList = days.length ? days.join(", ") : "צור 3 ימים לדוגמה";
    // Which days already hold items decides the scope: plan only the empty
    // days, or — when every day is taken (or there are no trip dates to tell) —
    // add just a few complementary activities instead of a second full plan.
    const plannedDays = new Set(existing.map((r) => r.day_date).filter((d): d is string => !!d));
    const emptyDays = days.filter((d) => !plannedDays.has(d));
    const allPlanned = existing.length > 0 && emptyDays.length === 0;
    let existingLines = "";
    if (existing.length) {
      const byDay = new Map<string, string[]>();
      for (const r of uniqueForPrompt(existing, MAX_EXISTING_ITINERARY_IN_PROMPT)) {
        const day = r.day_date ?? "?";
        const time = r.start_time ? `${r.start_time.slice(0, 5)} ` : "";
        byDay.set(day, [...(byDay.get(day) ?? []), `${time}${r.title}`]);
      }
      const perDay = [...byDay.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([day, titles]) => `${day}: ${titles.join("; ")}`)
        .join("\n");
      const scope = allPlanned
        ? "- לכל הימים כבר יש פריטים — אל תבנה מסלול שני. הוסף רק 2-5 פעילויות חדשות באמת בסך הכול, שמשלימות את הקיים, בימים ובשעות שבהם הן מתאימות."
        : `- תכנן רק את הימים שעדיין אין בהם פריטים: ${emptyDays.join(", ")}. אל תוסיף פריטים לימים שכבר יש בהם פריטים.`;
      existingLines = `
- פריטים שכבר קיימים במסלול, לפי יום:
${perDay}
${scope}
- לעולם אל תחזור על פעילות או מקום שכבר קיימים במסלול — גם לא בשם אחר, בכתיב אחר או ביום אחר.`;
    }
    const bookingBlock = itineraryBookingLines(bookings.stays, bookings.flights, days, body.time_zone);
    const windowLine =
      days.length && days.length < allDays.length
        ? `\nהטיול ארוך ומתוכנן בחלקים: עכשיו תכנן רק את הימים ${days[0]} עד ${days[days.length - 1]}. שאר הימים מתוכננים בנפרד.`
        : "";
    return `${context}${bookingBlock ? `\n${bookingBlock}` : ""}

צור מסלול יומי מוצע. הימים: ${dayList}${windowLine}
החזר JSON בלבד במבנה:
{"items":[{"day_date":"YYYY-MM-DD","start_time":"HH:MM","title":"שם הפעילות בעברית","description":"פרטים קצרים","category":"activity|food|transport|free","location":"שם מקום","wikipedia_title":"כותרת הערך בוויקיפדיה האנגלית או null","lat":32.0853,"lng":34.7818}]}

דרישות:
- ${allPlanned ? "כל פריט בשעה הגיונית ביחס לפריטים הקיימים באותו יום." : "3-5 פריטים לכל יום שאתה מתכנן, בסדר הגיוני לפי שעות (בוקר/צהריים/ערב). אסור להשאיר יום שאתה מתכנן בלי פריטים — גם ימי טיסות ומעבר: נסיעה לשדה סביב הטיסות, הגעה וצ'ק-אין, ופעילות ערב ביעד אם הזמן מאפשר."}
- התאם לקצב המשתתפים (ילדים/מבוגרים) ולהעדפות.
- ${SEASON_RULE}
- day_date חייב להיות אחד מהתאריכים שצוינו. כל הטקסט בעברית.${existingLines}${shabbat ? shabbatPromptLines(shabbat, days) : ""}
- ${WIKIPEDIA_TITLE_RULE}
- lat/lng: קואורדינטות עשרוניות משוערות אך אמיתיות של המקום הספציפי, לפי הידע שלך (הערכה טובה מספיקה לסמן על מפה, לא נדרשת דיוק סקר-קרקע). לפריטים כלליים ללא מקום מסוים (כמו "זמן חופשי") — השמט lat/lng.
- בקיצורים עבריים (כמו חב״ד, אונסק״ו, ארה״ב) כתוב את הגרשיים בתו ״ ולא במירכאות " — מירכאות רגילות שוברות את ה-JSON.`;
  }

  return `${context}

צור רשימת ציוד/צ'קליסט מותאמת לטיול הזה. החזר JSON בלבד במבנה:
{"items":[{"title":"שם הפריט בעברית","is_shared":true}]}

דרישות:
- 15-25 פריטים. is_shared=true לפריטים משותפים למשפחה, false לפריטים אישיים.
- התאם למשתתפים (תינוקות/ילדים), ליעד, לעונה ולהעדפות. כל הטקסט בעברית.
- בקיצורים עבריים (כמו חב״ד, אונסק״ו, ארה״ב) כתוב את הגרשיים בתו ״ ולא במירכאות " — מירכאות רגילות שוברות את ה-JSON.`;
}
