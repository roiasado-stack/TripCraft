/**
 * TripCraft AI generation — Supabase Edge Function (Deno).
 *
 * Runs the LLM server-side so the API key is never exposed to the browser,
 * verifies the caller owns the trip, then writes generated rows into the
 * trip's tables (RLS still applies because we use the caller's JWT).
 *
 * Deploy:
 *   supabase functions deploy generate
 *   supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
 */

import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  type FlightRow,
  type StayRow,
  flightWindow,
  itineraryBookingLines,
  outsideTrip,
  partyLine,
  staysLines,
  tripDays,
} from "./bookings.ts";
import { AGENDA_ITEM_SHAPE, AGENDA_RULES, sanitizeAgenda } from "./agenda.ts";
import { LENGTH_COUNT_TIMEOUT_MS, lengthVerdict, needsLengthCheck, type LengthCheckedKind } from "./agenda-length.ts";
import { type DayWindow, clipToWindow, parseDayWindow } from "./day-window.ts";
import { extractJson, extractJsonObjects } from "./json-extract.ts";
import { sanitizeScannedFlight } from "./scan-flight.ts";
import { type GenerateKind, isGenerateKind } from "./kinds.ts";
import {
  LENGTH_CHECKED_RUN_KINDS,
  MAX_TOKENS,
  PAID_CALL_TIMEOUT_MS,
  REFUSAL_WINDOW_MS,
  callCostUsd,
  initialHoldUsd,
  SHORT_ANSWER_MAX_TOKENS,
  scanHoldUsd,
  tooManyLengthRefusals,
} from "./cost-hold.ts";
import { capVerdict } from "../_shared/ai-caps.ts";
import { GENERATE_MAX_BODY_BYTES, readJsonCapped } from "../_shared/body-limit.ts";
import { paidCallBudgetMs } from "../_shared/deadline.ts";
import { MODEL_CALL_THREW_HEADER, failedCallCostUsd, modelCallFailureMessage } from "../_shared/model-call.ts";
import { PLACE_QUERY_MAX_CHARS, clampParticipants, clampTrip, generateBodyCap } from "../_shared/prompt-limits.ts";
import { SEASON_RULE, tripMonthsHe } from "./season.ts";
import { DEFAULT_MODEL, modelFor } from "./models.ts";
import { type ShabbatPlan, guardShabbatRows, keepsShabbat, neutralizeKosherRow, shabbatPromptLines } from "./shabbat.ts";
import { loadShabbatPlan } from "./shabbat-lookup.ts";

// Model per call kind: models.ts (itineraries on Sonnet 5.5, #146; everything else here).
const MODEL = DEFAULT_MODEL;
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

// Simple extraction/translation calls: less thinking, same answer, faster.
const EXTRACTION_OUTPUT_CONFIG = { effort: "low" } as const;
// Voucher scans: multi-page family e-tickets need every page read; low effort skimmed and dropped passengers/segments.
const VOUCHER_OUTPUT_CONFIG = { effort: "medium" } as const;

// Prices, MAX_TOKENS and the cost hold's sizing live in cost-hold.ts (pure, unit-tested).

// The daily caps (per user, app-wide, demo, private pool, an agent's own budget)
// live in _shared/ai-caps.ts, shared with `ask` — both write to the same
// agent_runs table, so the totals sum across both.

// Google place photos per signed-up user per day (the shared Google quota is about 100/day).
// Also an agent's floor (max(google_daily, this)); mirrored as AGENT_MIN_PHOTOS_PER_DAY in src/lib/agent-admin.ts.
const PLACE_PHOTOS_PER_USER_PER_DAY = 30;

/**
 * Which cap the caller, the demo pool (for anonymous callers) or the whole app
 * has hit: "month" for an agent's own monthly budget, "day" for every other
 * (and every unreadable) case, null when the call may go ahead. Truthy = stop.
 */
/** `ownHold`: this request's own pending hold, left out of the personal caps (ai-caps.ts). */
// deno-lint-ignore no-explicit-any
async function overDailyCap(supabase: any, isAnonymous: boolean, ownHold = 0): Promise<"day" | "month" | null> {
  const [mine, app, demo, privatePool, agent] = await Promise.all([
    supabase.rpc("my_agent_daily_cost_usd"),
    supabase.rpc("app_agent_daily_cost_usd"),
    isAnonymous ? supabase.rpc("anon_agent_daily_cost_usd") : Promise.resolve({ data: 0, error: null }),
    // Everyone who isn't an active agent, demo visitors included (migration 030).
    supabase.rpc("private_daily_cost_usd"),
    // An active travel agent (migration 022): their own day and month caps, or NULL.
    isAnonymous ? Promise.resolve({ data: null, error: null }) : supabase.rpc("my_agent_limits"),
  ]);
  return capVerdict({ isAnonymous, mine, app, demo, privatePool, agent, ownHold });
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Participant = {
  name: string;
  age: number | null;
  age_range: string | null;
  preferences: string[];
};

type PassportImage = { media_type: string; data: string };

type Body = {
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
type Bookings = { stays: StayRow[]; flights: FlightRow[] };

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
function normalizeTitle(title: string): string {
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
type ExistingRow = {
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

function buildPrompt(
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

/**
 * Anthropic responses aren't guaranteed to put the reply in content[0] — a
 * leading non-text block (e.g. thinking) pushes it later. Concatenate every
 * text block instead of indexing positionally.
 */
function extractText(payload: unknown): string {
  const blocks = (payload as { content?: unknown[] })?.content;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter((b): b is { type: string; text: string } => (b as { type?: string })?.type === "text")
    .map((b) => b.text)
    .join("\n");
}

// Service-role client used ONLY for photo_cache (migration 012). That table is
// deliberately not user-writable — a user who could write it could plant an
// image every other trip then shows — so it can't go through the caller's JWT.
let adminClient: ReturnType<typeof createClient> | null = null;
function adminDb(): ReturnType<typeof createClient> | null {
  if (!adminClient) {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return null;
    adminClient = createClient(url, key, { auth: { persistSession: false } });
  }
  return adminClient;
}
const photoCacheKey = (q: string) => q.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 200);

/**
 * Cleans a Wikipedia article title as the model wrote it (JSON field or the
 * `photo` kind's one-line answer): first line only, a pasted /wiki/ URL or
 * [[link]] unwrapped, quotes stripped, underscores → spaces. NONE/null, a
 * Hebrew answer or an implausibly long one all mean "no article" → null.
 */
function parseWikipediaTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let t = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const fromUrl = t.match(/wikipedia\.org\/wiki\/([^\s?#]+)/i);
  if (fromUrl) {
    try {
      t = decodeURIComponent(fromUrl[1]);
    } catch {
      t = fromUrl[1];
    }
  }
  t = t.replace(/^\[\[|\]\]$/g, "").replace(/^["“”`]+|["“”`]+$/g, "");
  if (/^'.*'$/.test(t)) t = t.slice(1, -1);
  t = t.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!t || /^(none|null|n\/a)\.?$/i.test(t)) return null;
  if (t.length > 150 || /[\u0590-\u05FF]/.test(t)) return null;
  return t;
}

const WIKIPEDIA_USER_AGENT = "TripCraft/1.0 (https://tripcraft-lac.vercel.app)";

/** Only ever store/show images served from Wikimedia's own upload hosts. */
// Wikipedia's page image isn't always a photograph (a museum's logo, a country's
// flag or map, a city's coat of arms). Same pattern as src/lib/photo-url.ts —
// `npm run rules` fails if the two differ.
const NOT_A_PHOTO =
  /\.svg(\.png)?$|(^|[^a-z])(logo|logotype|emblem|coat[ _-]of[ _-]arms|flag[ _-]of|seal[ _-]of|map[ _-]of|(location|locator|relief|topographic)[ _-]?map|wappen|escudo|blason|bandera|karte)([^a-z]|$)/i;

function looksLikePhoto(u: string): boolean {
  try {
    return !NOT_A_PHOTO.test(decodeURIComponent(new URL(u).pathname.split("/").pop() ?? ""));
  } catch {
    return false;
  }
}

function isWikimediaImage(u: unknown): u is string {
  if (typeof u !== "string") return false;
  try {
    const p = new URL(u);
    return p.protocol === "https:" && (p.hostname === "upload.wikimedia.org" || p.hostname === "thumb.wikimedia.org");
  } catch {
    return false;
  }
}

/**
 * The page image of the English Wikipedia article with EXACTLY this title
 * (redirects followed, so alternate names resolve to the canonical article).
 * Deliberately no free-text search fallback: search maps "Baths of Aphrodite"
 * to Adonis Baths and "Paphos seafood restaurant" to Taco Bell — a miss must
 * stay a miss (null), which MediaCard renders as its gradient fallback.
 *
 * Best-effort, never throws: any failure resolves to { url: null, fail } with
 * a short reason, fed into the generation diagnostics in agent_runs. Hits are
 * cached in photo_cache under `wiki:<title>` (misses aren't — the article or
 * its image may appear later).
 */
async function wikipediaPhoto(title: string): Promise<{ url: string | null; fail?: string; cached?: boolean }> {
  const clean = title.replace(/_/g, " ").replace(/\s+/g, " ").trim().slice(0, 250);
  const normalized = photoCacheKey(clean);
  if (!normalized) return { url: null, fail: "empty_title" };
  const cacheKey = `wiki:${normalized}`;
  const db = adminDb();
  if (db) {
    try {
      const { data } = await db.from("photo_cache").select("url").eq("query_key", cacheKey).maybeSingle();
      const cachedUrl = (data as { url?: string } | null)?.url;
      // A logo cached before the photo filter existed is skipped (and re-looked-up).
      if (isWikimediaImage(cachedUrl) && looksLikePhoto(cachedUrl)) return { url: cachedUrl, cached: true };
    } catch {
      // Cache is an optimization only — fall through to Wikipedia.
    }
  }
  try {
    const url =
      "https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1" +
      `&prop=pageimages&piprop=thumbnail&pithumbsize=1280&titles=${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": WIKIPEDIA_USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("Wikipedia lookup failed", res.status, body.slice(0, 200));
      return { url: null, fail: `http_${res.status}` };
    }
    const data = await res.json();
    const page = data?.query?.pages?.[0];
    if (!page || page.missing || page.invalid) return { url: null, fail: `missing:${clean.slice(0, 40)}` };
    const found = page.thumbnail?.source;
    if (!found) return { url: null, fail: `no_image:${clean.slice(0, 40)}` };
    if (!isWikimediaImage(found)) return { url: null, fail: "bad_host" };
    if (!looksLikePhoto(found)) return { url: null, fail: `not_a_photo:${clean.slice(0, 40)}` };
    if (db) {
      try {
        // Awaited on purpose: an un-awaited write can be cut off when the function returns.
        await db.from("photo_cache").upsert({ query_key: cacheKey, url: found });
      } catch {
        // Best-effort.
      }
    }
    return { url: found };
  } catch (e) {
    console.error("Wikipedia lookup threw", e);
    return { url: null, fail: `exception:${String(e).slice(0, 80)}` };
  }
}

/**
 * Looks up approximate coordinates for `query` via OpenStreetMap's free
 * Nominatim API. Same resilience contract as wikipediaPhoto: never
 * throws, resolves to null on any failure (empty result set, network error,
 * non-OK response, unparsable numbers) — a geocoding miss must never block
 * add/edit or generation. Failures are logged server-side only.
 *
 * Nominatim's usage policy requires a descriptive User-Agent (requests are
 * rejected without one) and caps public usage at ~1 request/second with no
 * parallel requests. This is only ever called once per manual add/edit save
 * (a single user action), trivially within that limit — no throttling here.
 * Do not reuse this for batch-geocoding AI-generated lists; those get their
 * coordinates from the model itself (see buildPrompt's lat/lng fields).
 */
async function geocodeWithNominatim(query: string): Promise<{ lat: number; lng: number } | null> {
  if (!query.trim()) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "TripCraft/1.0 (travel planning app)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("Nominatim search failed", res.status, await res.text().catch(() => ""));
      return null;
    }
    const data = await res.json();
    const hit = data?.[0];
    if (!hit?.lat || !hit?.lon) return null;
    const lat = Number(hit.lat);
    const lng = Number(hit.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch (e) {
    console.error("Nominatim search threw", e);
    return null;
  }
}

/** No time left before the request's deadline for a paid call (_shared/deadline.ts): 503, the hold is dropped. */
class DeadlineError extends Error {}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // The paid calls' deadline counts from here (_shared/deadline.ts).
  const requestStart = Date.now();

  // A usage row inserted before the caps are read, with an estimated cost
  // (cost-hold.ts), so requests running in parallel count against the caps
  // while in flight. logRun turns it into the real row (or a $0 error row);
  // if neither happened, finally deletes it. `settled`: the real cost is
  // already on the row (settleCost), so finally keeps it even if the work
  // after the paid call throws.
  let reservation: { id: string; kind: string; heldUsd: number; settled?: boolean } | null = null;

  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "ANTHROPIC_API_KEY is not set" }), {
        status: 500,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Client bound to the caller's JWT → RLS enforced on every write.
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const { data: auth } = await supabase.auth.getUser();
    if (!auth?.user) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Size cap (#78) before anything is parsed or held: see _shared/body-limit.ts.
    const read = await readJsonCapped(req, GENERATE_MAX_BODY_BYTES);
    if (!read.ok) {
      return new Response(JSON.stringify({ error: read.error }), {
        status: read.error === "request_too_large" ? 413 : 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const body = read.value as Body;
    // Only the scans carry files; every other kind is a few KB (#78 phase 3).
    if (!body || typeof body !== "object") {
      return new Response(JSON.stringify({ error: "bad_json" }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    // Only the kinds this function serves (kinds.ts): an unknown one would take a
    // hold and fall through buildPrompt to a full-length model call.
    if (!isGenerateKind(body.kind)) {
      return new Response(JSON.stringify({ error: "bad_kind" }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (read.bytes > generateBodyCap(body.kind, GENERATE_MAX_BODY_BYTES)) {
      return new Response(JSON.stringify({ error: "request_too_large" }), {
        status: 413,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    // Request-supplied prompt text is bounded here, before any hold is sized
    // (_shared/prompt-limits.ts): the trip fields and participants feed
    // buildPrompt, the query feeds the photo / geocode sub-calls.
    body.trip = clampTrip(body.trip);
    body.participants = clampParticipants(body.participants);
    body.query = typeof body.query === "string" ? body.query.slice(0, PLACE_QUERY_MAX_CHARS) : undefined;

    const logRun = async (fields: {
      kind: string;
      tripId: string | null;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      latencyMs: number;
      status: "ok" | "error";
      errorMessage?: string;
    }) => {
      try {
        // Service role only (migration 018): users can't write usage rows, or a
        // fake cost could fill the app-wide cap and switch AI off for everyone.
        const row = {
          trip_id: fields.tripId,
          user_id: auth.user.id,
          kind: fields.kind,
          input_tokens: fields.inputTokens,
          output_tokens: fields.outputTokens,
          cost_usd: fields.costUsd,
          latency_ms: fields.latencyMs,
          status: fields.status,
          error_message: fields.errorMessage?.slice(0, 500) ?? null,
        };
        if (reservation && reservation.kind === fields.kind) {
          const id = reservation.id;
          reservation = null;
          await adminDb()?.from("agent_runs").update(row).eq("id", id);
        } else {
          await adminDb()?.from("agent_runs").insert(row);
        }
      } catch {
        // Monitoring must never break generation.
      }
    };

    // The real cost goes on the hold as soon as `usage` is read (#78 phase 3),
    // before any post-processing (parsing, photo lookups, inserts) that could
    // throw: finally then keeps the row instead of deleting a paid call's only
    // record. The closing logRun of the same kind still rewrites it with the
    // diagnostics.
    const settleCost = async (fields: { kind: string; inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number }) => {
      if (!reservation || reservation.kind !== fields.kind) return;
      try {
        const { error } = (await adminDb()
          ?.from("agent_runs")
          .update({
            input_tokens: fields.inputTokens,
            output_tokens: fields.outputTokens,
            cost_usd: fields.costUsd,
            latency_ms: fields.latencyMs,
            status: "ok",
          })
          .eq("id", reservation.id)) ?? { error: "no_service_client" };
        if (!error) reservation.settled = true;
      } catch {
        // The hold stays at its estimate, which is never below a call it allowed.
      }
    };

    // A hold for a paid call, inserted before the caps are read. Returns the amount
    // held, or null when no row could be written: the caller then makes no paid
    // call (fail closed, #78 phase 3).
    const takeHold = async (kind: string, costUsd: number, tripId: string | null): Promise<number | null> => {
      const db = adminDb();
      if (!db) return null;
      try {
        const { data, error } = await db
          .from("agent_runs")
          .insert({ trip_id: tripId, user_id: auth.user.id, kind, cost_usd: costUsd, status: "pending" })
          .select("id")
          .single();
        if (error || !data) return null;
        reservation = { id: (data as { id: string }).id, kind, heldUsd: costUsd };
        return costUsd;
      } catch {
        return null;
      }
    };

    const holdFailedResponse = (extra: Record<string, unknown> = {}) =>
      new Response(JSON.stringify({ error: "hold_failed", ...extra }), {
        status: 503,
        headers: { ...cors, "Content-Type": "application/json" },
      });

    // Every paid model call goes through here: cut off at min(PAID_CALL_TIMEOUT_MS,
    // the request's deadline) (#78). A timeout or network failure comes back as a
    // non-OK response marked with MODEL_CALL_THREW_HEADER: the request already
    // reached Anthropic and is billed, so logCallFailure keeps the hold as its
    // cost; a real HTTP error from Anthropic is logged at $0. Too little time
    // left → DeadlineError, answered 503 below with the hold dropped, and no call made.
    const callModel = async (request: Record<string, unknown>): Promise<Response> => {
      const budgetMs = paidCallBudgetMs(requestStart, Date.now(), PAID_CALL_TIMEOUT_MS);
      if (budgetMs === null) throw new DeadlineError("deadline");
      try {
        return await fetch(ANTHROPIC_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, ...request }),
          signal: AbortSignal.timeout(budgetMs),
        });
      } catch (err) {
        return new Response(modelCallFailureMessage(err), { status: 504, headers: { [MODEL_CALL_THREW_HEADER]: "1" } });
      }
    };

    // The error row for a non-OK callModel response; returns its detail text.
    // Thrown (timeout / network): the call was billed, so the row keeps this
    // kind's hold. Anthropic's own HTTP error: $0.
    const logCallFailure = async (kind: string, tripId: string | null, res: Response, latencyMs: number): Promise<string> => {
      const detail = await res.text().catch(() => "");
      const threw = res.headers.get(MODEL_CALL_THREW_HEADER) !== null;
      const heldUsd = reservation && reservation.kind === kind ? reservation.heldUsd : 0;
      await logRun({
        kind,
        tripId,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: failedCallCostUsd({ threw, worstCaseUsd: heldUsd }),
        latencyMs,
        status: "error",
        errorMessage: detail,
      });
      return detail;
    };

    const capResponse = (cap: "day" | "month", extra: Record<string, unknown> = {}) =>
      new Response(JSON.stringify({ error: cap === "month" ? "monthly_cap_reached" : "daily_cap_reached", ...extra }), {
        status: 429,
        headers: { ...cors, "Content-Type": "application/json" },
      });

    // The guard every document scan passes before its paid call (#72, #78).
    // null means the call may go ahead; otherwise the response to send, with
    // `refusal` added to its body.
    //  1. A user with more than MAX_LENGTH_REFUSALS length refusals in the last
    //     REFUSAL_WINDOW_MS gets 429 before the counter is called (the hold is
    //     deleted in finally). Accepted limits (#78 phase 3): it is per account
    //     (several accounts each get their own allowance) and it fails open (an
    //     unreadable count lets the scan through). It only spares the counter,
    //     which is free; a refused scan never reaches the paid call either way.
    //  2. Length limit: Anthropic counts the exact request - we never parse the
    //     PDF here. Only PDFs are counted. A refusal is logged at cost 0 (turning
    //     the hold into a zero row, so the thresholds can be tuned from agent_runs).
    //  3. The hold is raised to the most this call can cost (scanHoldUsd) and the
    //     caps are read again; over a cap → a $0 error row and 429.
    const guardScan = async (
      kind: LengthCheckedKind,
      tripId: string | null,
      images: { media_type: string }[],
      content: unknown[],
      refusal: Record<string, unknown>,
    ): Promise<Response | null> => {
      let countedTokens: number | null = null;
      if (needsLengthCheck(images)) {
        const db = adminDb();
        if (db) {
          // Service role, the caller's own rows only. An unreadable count lets the
          // scan through: the counter below still fails closed and costs nothing.
          const { data: recent, error: recentError } = await db
            .from("agent_runs")
            .select("error_message")
            .eq("user_id", auth.user.id)
            .eq("status", "error")
            .in("kind", [...LENGTH_CHECKED_RUN_KINDS])
            .gte("created_at", new Date(Date.now() - REFUSAL_WINDOW_MS).toISOString())
            .order("created_at", { ascending: false })
            .limit(50);
          if (recentError) console.error("Refusal count failed", recentError);
          const messages = ((recent ?? []) as { error_message: string | null }[]).map((r) => r.error_message);
          if (tooManyLengthRefusals(messages)) {
            return new Response(JSON.stringify({ error: "length_check_failed", ...refusal }), {
              status: 429,
              headers: { ...cors, "Content-Type": "application/json" },
            });
          }
        }

        const countStart = Date.now();
        let countStatus: number | null = null;
        let countBody: unknown = null;
        try {
          const countRes = await fetch(`${ANTHROPIC_URL}/count_tokens`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": apiKey,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content }] }),
            signal: AbortSignal.timeout(LENGTH_COUNT_TIMEOUT_MS),
          });
          countStatus = countRes.status;
          countBody = countRes.ok ? await countRes.json() : await countRes.text();
        } catch (err) {
          countBody = String(err);
        }
        const verdict = lengthVerdict(kind, countStatus, countBody);
        if (!verdict.ok) {
          await logRun({
            kind: `generate_${kind}`,
            tripId,
            inputTokens: verdict.tokens ?? 0,
            outputTokens: 0,
            costUsd: 0,
            latencyMs: Date.now() - countStart,
            status: "error",
            errorMessage: `${verdict.error}: status=${countStatus} tokens=${verdict.tokens ?? "?"}${typeof countBody === "string" ? ` ${countBody}` : ""}`,
          });
          return new Response(JSON.stringify({ error: verdict.error, ...refusal }), {
            status: verdict.error === "length_check_failed" ? 503 : 400,
            headers: { ...cors, "Content-Type": "application/json" },
          });
        }
        countedTokens = verdict.tokens;
      }

      // The raise must land, or the paid call would run under the small first hold
      // (#78 phase 3): a failed update (or no hold at all) → a $0 row and 503.
      const raisedHold = scanHoldUsd(countedTokens, images.length);
      let raised = false;
      if (reservation) {
        try {
          const { data: raisedRows, error: raiseError } = (await adminDb()
            ?.from("agent_runs")
            .update({ cost_usd: raisedHold })
            .eq("id", reservation.id)
            .select("id")) ?? { data: null, error: "no_service_client" };
          raised = !raiseError && Array.isArray(raisedRows) && raisedRows.length === 1;
          if (raised) reservation.heldUsd = raisedHold;
        } catch {
          raised = false;
        }
      }
      if (!raised) {
        await logRun({
          kind: `generate_${kind}`,
          tripId,
          inputTokens: countedTokens ?? 0,
          outputTokens: 0,
          costUsd: 0,
          latencyMs: 0,
          status: "error",
          errorMessage: `hold_raise_failed: tokens=${countedTokens ?? "?"} images=${images.length}`,
        });
        return holdFailedResponse(refusal);
      }
      // ownHold = what the row now holds, so the personal caps leave out exactly that.
      const cap = await overDailyCap(supabase, isAnonymous, raisedHold);
      if (cap) {
        await logRun({
          kind: `generate_${kind}`,
          tripId,
          inputTokens: countedTokens ?? 0,
          outputTokens: 0,
          costUsd: 0,
          latencyMs: 0,
          status: "error",
          errorMessage: `cap_after_hold: ${cap} tokens=${countedTokens ?? "?"} images=${images.length}`,
        });
        return capResponse(cap, refusal);
      }
      return null;
    };

    // The daily cap tracks Anthropic token spend (agent_runs) — every kind
    // that calls the LLM is capped, including "passports" below. "photo" and
    // "geocode" are gated separately below instead of rejected here: their
    // small LLM sub-call (Wikipedia-title resolution / Hebrew translation) is
    // simply skipped over the cap, and the request still answers { ok: true }
    // with a null photo / the untranslated query, never a 429.
    const isAnonymous = auth.user.is_anonymous === true;
    // Demo sessions never send documents to the model: scans are costly
    // vision calls and would mean a stranger's passport photo reaching us.
    if (isAnonymous && (body.kind === "passports" || body.kind === "voucher" || body.kind === "agenda")) {
      return new Response(JSON.stringify({ error: "demo_not_allowed" }), {
        status: 403,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Google Places kinds spend Google quota, not Anthropic tokens: they're
    // bounded by the daily quota caps set in Google Cloud, not by agent_runs.
    if (body.kind !== "photo" && body.kind !== "geocode" && body.kind !== "place_resolve" && body.kind !== "place_photo") {
      // Hold an estimate of this request's cost BEFORE reading the caps, so
      // requests running in parallel see each other's holds (#78). Over a cap:
      // 429, and finally deletes the hold. The scans raise it in guardScan.
      // No hold row (no service client, insert failed) → 503 and no paid call:
      // an un-held call would be invisible to every parallel request's caps.
      const held = await takeHold(`generate_${body.kind}`, initialHoldUsd(body.kind), body.trip_id ?? null);
      if (held === null) return holdFailedResponse();
      const cap = await overDailyCap(supabase, isAnonymous, held);
      if (cap) return capResponse(cap);
    }

    // Passport scanning returns parsed travellers to the client for review and
    // writes nothing, so it needs no trip ownership check — but it still costs
    // money, so it's still capped and logged (trip_id: null — see agent_runs).
    if (body.kind === "passports") {
      const images = (body.images ?? []).slice(0, 8);
      if (!images.length) {
        return new Response(JSON.stringify({ error: "no_images", items: [] }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }

      const content: unknown[] = images.map((img) =>
        img.media_type === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: img.media_type, data: img.data } }
          : { type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } },
      );
      const today = new Date().toISOString().slice(0, 10);
      content.push({
        type: "text",
        text: `אלה דרכונים, או מסמך שמפרט רשימת נוסעים (רשימת שמות, מניפסט, אישור הזמנה). עבור כל דרכון או כל נוסע ברשימה, חלץ את השם ואת תאריך הלידה (Date of Birth בעמוד הנתונים של דרכון, או עמודת תאריך לידה ברשימה), וחשב ממנו את הגיל הנוכחי. אם ברשימה מופיע גיל במקום תאריך לידה — השתמש בו.

היום הוא ${today}. חשב גיל = השנה הנוכחית פחות שנת הלידה, ואם יום-והחודש של יום ההולדת עוד לא הגיעו השנה (ביחס ל-${today}) — הפחת עוד 1.

החזר JSON בלבד, ללא טקסט נוסף:
{"items":[{"name":"שם מלא בעברית אם אפשר, אחרת כפי שמופיע","age":34}]}

כללים:
- פריט אחד לכל דרכון או נוסע, באותו סדר שבו הופיעו.
- אם לא ניתן לקרוא את השם — דלג עליו.
- אם לא ניתן לקרוא את תאריך הלידה בבירור — החזר age: null, אל תנחש.
- אל תמציא פרטים. אל תחזיר מספרי דרכון או כל מידע אחר.`,
      });

      const refused = await guardScan("passports", null, images, content, { items: [] });
      if (refused) return refused;

      const runStart = Date.now();
      const visionRes = await callModel({
        output_config: EXTRACTION_OUTPUT_CONFIG,
        messages: [{ role: "user", content }],
      });
      const latencyMs = Date.now() - runStart;

      if (!visionRes.ok) {
        const detail = await logCallFailure("generate_passports", null, visionRes, latencyMs);
        return new Response(JSON.stringify({ error: "llm_failed", detail, items: [] }), {
          status: 502,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }

      const visionPayload = await visionRes.json();
      const visionUsage = visionPayload?.usage ?? {};
      const visionInputTokens = Number(visionUsage.input_tokens ?? 0);
      const visionOutputTokens = Number(visionUsage.output_tokens ?? 0);
      const visionCostUsd =
        callCostUsd(visionInputTokens, visionOutputTokens);
      await settleCost({ kind: "generate_passports", inputTokens: visionInputTokens, outputTokens: visionOutputTokens, costUsd: visionCostUsd, latencyMs });

      const visionText = extractText(visionPayload);
      const parsedVision = extractJson(visionText);
      const people = Array.isArray(parsedVision?.items) ? parsedVision!.items : [];
      const items = people
        .map((raw) => {
          const p = raw as Record<string, unknown>;
          const age = typeof p.age === "number" && p.age >= 0 && p.age <= 120 ? p.age : null;
          return {
            name: String(p.name ?? "").trim().slice(0, 120),
            age,
            age_range: null,
            preferences: [] as string[],
          };
        })
        .filter((p) => p.name);

      await logRun({
        kind: "generate_passports",
        tripId: null,
        inputTokens: visionInputTokens,
        outputTokens: visionOutputTokens,
        costUsd: visionCostUsd,
        latencyMs,
        status: "ok",
        // Zero items usually means the model declined to read the photo (glare,
        // blur, or caution around ID documents) rather than a code failure —
        // keep its raw answer so a report of "couldn't identify" is diagnosable
        // from the monitoring table instead of guessing blind.
        errorMessage:
          items.length === 0
            ? `empty_result: stop=${visionPayload?.stop_reason} blocks=${(visionPayload?.content ?? []).map((b: { type?: string }) => b?.type).join(",")} text=${visionText.slice(0, 300)}`
            : undefined,
      });
      return new Response(JSON.stringify({ ok: true, items }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Agenda: a document's day-by-day programme (the Itinerary tab's PDF
    // import). Like "passports" it writes nothing — the client shows the rows
    // for review and inserts them under its own RLS — so no trip check here;
    // still a capped, logged vision call.
    if (body.kind === "agenda") {
      const images = (body.images ?? []).slice(0, 8);
      if (!images.length) {
        return new Response(JSON.stringify({ error: "no_images", ok: false, items: [] }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const content: unknown[] = images.map((img) =>
        img.media_type === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: img.media_type, data: img.data } }
          : { type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } },
      );
      content.push({
        type: "text",
        text: `זהו תוכנית טיול או אג'נדה. חלץ ממנה את התוכנית היומית — כל השורות המתוזמנות, יום אחר יום, מכל העמודים.

החזר JSON בלבד, ללא טקסט נוסף:
{"items":[ ${AGENDA_ITEM_SHAPE}, ... ]}

${AGENDA_RULES}`,
      });

      const refused = await guardScan("agenda", body.trip_id ?? null, images, content, { ok: false, items: [] });
      if (refused) return refused;

      const runStart = Date.now();
      const agendaRes = await callModel({
        output_config: EXTRACTION_OUTPUT_CONFIG,
        messages: [{ role: "user", content }],
      });
      const latencyMs = Date.now() - runStart;
      if (!agendaRes.ok) {
        await logCallFailure("generate_agenda", body.trip_id ?? null, agendaRes, latencyMs);
        // The provider's error stays in the log; the client gets only the code.
        return new Response(JSON.stringify({ error: "llm_failed", ok: false, items: [] }), {
          status: 502,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const payload = await agendaRes.json();
      const usage = payload?.usage ?? {};
      const inputTokens = Number(usage.input_tokens ?? 0);
      const outputTokens = Number(usage.output_tokens ?? 0);
      await settleCost({ kind: "generate_agenda", inputTokens, outputTokens, costUsd: callCostUsd(inputTokens, outputTokens), latencyMs });
      const items = sanitizeAgenda(extractJson(extractText(payload))?.items);
      await logRun({
        kind: "generate_agenda",
        tripId: body.trip_id ?? null,
        inputTokens,
        outputTokens,
        costUsd: callCostUsd(inputTokens, outputTokens),
        latencyMs,
        status: "ok",
        errorMessage: items.length ? undefined : `empty_agenda: stop=${payload?.stop_reason}`,
      });
      return new Response(JSON.stringify({ ok: true, items }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Voucher scanning (flight/hotel/car-rental booking confirmations) returns a
    // classified record (for flights: every segment in the document, with the
    // first also in `data`) for client-side review only and writes nothing
    // itself — same reasoning as "passports" above: no trip ownership check
    // needed (this also covers the Wizard's logistics step, called before a
    // trip row exists at all), but it's still a vision call so still capped
    // and logged (trip_id: null when called without a real trip yet).
    if (body.kind === "voucher") {
      const images = (body.images ?? []).slice(0, 8);
      if (!images.length) {
        return new Response(JSON.stringify({ error: "no_images", ok: false }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }

      const content: unknown[] = images.map((img) =>
        img.media_type === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: img.media_type, data: img.data } }
          : { type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } },
      );

      const hintLabels: Record<string, string> = { flight: "טיסה", hotel: "מלון", car: "רכב/העברה" };
      const hintLine =
        body.hint && hintLabels[body.hint]
          ? `המשתמש חושב שזהו אישור הזמנה מסוג "${hintLabels[body.hint]}", אך סווג לפי תוכן המסמך בפועל, והחזר את כל ההזמנות שבו מכל הסוגים.\n\n`
          : "";

      content.push({
        type: "text",
        text: `זהו את ההזמנות שבמסמך המצורף (טיסות / מלונות / השכרת רכב או הסעות), וחלץ מהן את הפרטים בדיוק כפי שהם מופיעים במסמך.

המסמך עשוי להשתרע על פני כמה עמודים — למשל כרטיס אלקטרוני נפרד לכל נוסע, או עמודים נפרדים לטיסת ההלוך ולטיסת החזור. קרא את כל העמודים עד הסוף, לא רק את הראשון, ואסוף את הפרטים מכולם.

מסמך אחד יכול להכיל כמה הזמנות מסוגים שונים — למשל טיסות ושני מלונות באותו קובץ. החזר את כולן. גם הצעת מחיר, תוכנית טיול או סיכום הזמנה משולב ממערכת הזמנות (גם אם כתוב בו שהמקומות עוד לא הוזמנו) נחשבים: חלץ את הטיסות, המלונות והרכבים שמפורטים בו. התעלם מחלקים שאינם טיסה, מלון, רכב/הסעה או תוכנית יומית (ביטוח, תנאי ביטול, מחירים, פרטי קשר).

${hintLine}החזר JSON בלבד, ללא טקסט נוסף, במבנה:
{"bookings":[ ...הזמנה אחת או יותר... ],"destination":"עיר, מדינה","passengers":[{"name":"שם הנוסע כפי שמודפס","type":"adult|child|infant|null","birth_date":null,"meal_code":null}],"itinerary":[ ...פעילויות התוכנית היומית, אם יש... ]}

כל פריט ב-bookings הוא אחד מהבאים.

טיסות (פריט אחד עם כל קטעי הטיסה שבמסמך):
{"doc_type":"flight","segments":[{"direction":"outbound","airline":"שם חברת התעופה כפי שמופיע במסמך","flight_number":"מספר טיסה","from_airport":"עיר וקוד השדה, למשל Bangkok (BKK)","from_iata":"BKK","to_airport":"עיר וקוד השדה, למשל Tel Aviv (TLV)","to_iata":"TLV","depart_at":"YYYY-MM-DDTHH:MM:00","arrive_at":"YYYY-MM-DDTHH:MM:00","from_terminal":null,"to_terminal":null,"seats":null,"baggage":null,"booking_ref":null,"notes":null},{"direction":"inbound","airline":"שם חברת התעופה כפי שמופיע במסמך","flight_number":"מספר טיסה","from_airport":"עיר וקוד השדה, למשל Bangkok (BKK)","from_iata":"BKK","to_airport":"עיר וקוד השדה, למשל Tel Aviv (TLV)","to_iata":"TLV","depart_at":"YYYY-MM-DDTHH:MM:00","arrive_at":"YYYY-MM-DDTHH:MM:00","from_terminal":null,"to_terminal":null,"seats":null,"baggage":null,"booking_ref":null,"notes":null}]}

segments (כל קטעי הטיסה שבמסמך):
- פריט אחד לכל קטע טיסה: טיסת ההלוך, טיסת החזור, וכל רגל של טיסת המשך (קונקשן) כקטע נפרד. אל תחזיר רק את הטיסה הראשונה.
- לפי סדר כרונולוגי של זמן ההמראה.
- אותה טיסה שמופיעה בעמוד של כל נוסע היא קטע אחד — לא קטע לכל נוסע.
- direction לכל קטע: "outbound" אם הקטע יוצא מישראל, "inbound" אם הוא נוחת בישראל; רגל של טיסת המשך מקבלת את הכיוון של המסלול שהיא חלק ממנו (הלוך או חזור). אם לא ברור, "outbound".
- seats: המושבים של כל הנוסעים בקטע הזה, אם מודפסים.
- from_airport / to_airport: שם העיר וקוד השדה בלבד, למשל "Hangzhou (HGH)". בלי מילת "Terminal" ובלי מספר הטרמינל.
- from_iata / to_iata: קוד IATA בן 3 אותיות לועזיות של שדה ההמראה ושל שדה הנחיתה (למשל "BKK", "TLV", "CNX"), כפי שמודפס במסמך או לפי שם השדה המודפס. אם לא ברור איזה שדה (למשל רק "Bangkok", ויש בעיר שני שדות) — null.
- depart_at: שעת ההמראה המקומית בשדה ההמראה, בדיוק כפי שמודפסת. arrive_at: שעת הנחיתה המקומית בשדה הנחיתה, בדיוק כפי שמודפסת (כולל תאריך הנחיתה, גם כשהוא למחרת). בלי אזור זמן, בלי Z ובלי היסט (+07:00) — ואל תמיר בין אזורי זמן.
- from_terminal / to_terminal: הטרמינל בלבד (למשל "3" או "A") כשהוא מודפס במסמך — גם אם הוא כתוב באותה שורה עם שם השדה.

מלון (פריט נפרד לכל מלון):
{"doc_type":"hotel","data":{"hotel_name":"שם המלון","address":null,"check_in":"YYYY-MM-DD","check_out":"YYYY-MM-DD","booking_ref":null,"phone":null,"url":null,"notes":null}}
- notes: סוג החדר ובסיס האירוח אם מודפסים (למשל "חדר דאבל דלוקס, ארוחת בוקר").

השכרת רכב או הסעה (פריט נפרד לכל אחת):
{"doc_type":"car","data":{"provider":"שם חברת ההשכרה או ההסעה","pickup_location":"נקודת איסוף","dropoff_location":null,"pickup_at":"YYYY-MM-DDTHH:MM:00","return_at":null,"booking_ref":null,"phone":null,"url":null,"notes":null}}

אם אין במסמך אף טיסה, מלון או רכב/הסעה שאפשר לזהות בבירור:
{"bookings":[],"destination":null,"passengers":[],"itinerary":[ ...התוכנית היומית אם יש, אחרת ריק... ]}

כללים:
- כל שדה שלא מופיע במסמך בבירור — החזר null, אל תמציא ואל תנחש. בהצעת מחיר בלי מספר הזמנה, booking_ref הוא null.
- תאריכים/שעות: קרא בדיוק את מה שמודפס במסמך, ללא המרת אזור זמן.
- שמות (חברת תעופה, מלון, ספק) — השאר בשפה שבה הם מופיעים במסמך (עברית או לועזית), אל תתרגם.
- אם אתה לא בטוח שחלק מסוים הוא הזמנה — השמט אותו, עדיף על פני הזמנה שגויה.

destination (יעד הטיול שההזמנה מרמזת עליו):
- בפורמט "עיר, מדינה" בעברית, למשל "רומא, איטליה".
- מלון: העיר שבה נמצא המלון. טיסה: הקצה של המסלול שאינו בישראל (ביעד הסופי של מסלול ההלוך, במוצא של מסלול החזור — לא עיר של עצירת ביניים). רכב/הסעה: העיר של נקודת האיסוף.
- כשיש במסמך כמה הזמנות: לפי המלון הראשון בטיול אם יש מלון, אחרת לפי הטיסה.
- אם לא ניתן להסיק את העיר בבירור מהמסמך — null. אל תנחש.

passengers (הנוסעים/האורחים ששמם מודפס בהזמנה):
- פריט אחד לכל אדם ששמו מודפס במסמך. אם אין שמות במסמך — מערך ריק [].
- רשום את כל הנוסעים ששמם מופיע בעמוד כלשהו של המסמך. אל תעצור אחרי העמוד הראשון או אחרי הנוסע הראשון — בכרטיס משפחתי יש לרוב עמוד (כרטיס אלקטרוני) נפרד לכל נוסע.
- כל אדם מופיע פעם אחת בלבד: אותו נוסע שמופיע בכמה עמודים הוא פריט אחד.
- name: בפורמט קריא "שם פרטי שם משפחה" (למשל COHEN/ROI MR ← "Roi Cohen"), ללא תארים או סימוני סוג (MR/MRS/MS/MSTR/MISS/CHD/INF/ADT).
- name: השאר את השם בכתב שבו הוא מודפס — שם לועזי נשאר באותיות לועזיות ושם עברי נשאר בעברית. אל תתעתק ואל תתרגם שמות.
- אל תמציא שמות, אל תשלים שם חלקי ואל תנחש שם שלא מודפס בבירור.
- type: "adult" / "child" / "infant" רק אם מופיע במסמך סימון סוג נוסע מפורש (ADT/CHD/INF, מבוגר/ילד/תינוק, Adult/Child/Infant). אחרת null — אל תסיק סוג מהשם או מהתואר.
- birth_date: "YYYY-MM-DD" רק אם תאריך הלידה מודפס במסמך, אחרת null.
- meal_code: קוד הארוחה המיוחדת כפי שמודפס (למשל KSML, VGML, VLML, AVML), אחרת null.

itinerary (התוכנית היומית — רק אם המסמך כולל תוכנית לפי ימים, למשל תוכנית טיול של סוכנות או אג'נדה של כנס):
כל פריט: ${AGENDA_ITEM_SHAPE}
${AGENDA_RULES}`,
      });

      const refused = await guardScan("voucher", body.trip_id ?? null, images, content, { ok: false });
      if (refused) return refused;

      const runStart = Date.now();
      const visionRes = await callModel({
        output_config: VOUCHER_OUTPUT_CONFIG,
        messages: [{ role: "user", content }],
      });
      const latencyMs = Date.now() - runStart;

      if (!visionRes.ok) {
        const detail = await logCallFailure("generate_voucher", body.trip_id ?? null, visionRes, latencyMs);
        return new Response(JSON.stringify({ error: "llm_failed", detail, ok: false }), {
          status: 502,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }

      const visionPayload = await visionRes.json();
      const visionUsage = visionPayload?.usage ?? {};
      const visionInputTokens = Number(visionUsage.input_tokens ?? 0);
      const visionOutputTokens = Number(visionUsage.output_tokens ?? 0);
      const visionCostUsd =
        callCostUsd(visionInputTokens, visionOutputTokens);
      // The real cost is on the row before the post-processing below runs (#78 phase 3).
      await settleCost({ kind: "generate_voucher", inputTokens: visionInputTokens, outputTokens: visionOutputTokens, costUsd: visionCostUsd, latencyMs });

      const visionText = extractText(visionPayload);
      const parsedVision = extractJson(visionText);
      // One document may hold several bookings of different types (a booking
      // platform's combined quote: flights + hotels). The model answers
      // {bookings:[{doc_type, data|segments}…]}; the old single shape
      // {doc_type, data, segments} is still accepted as one booking.
      const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
      const rawBookings: Record<string, unknown>[] = Array.isArray(parsedVision?.bookings)
        ? (parsedVision!.bookings as unknown[]).filter(isObj)
        : parsedVision && typeof parsedVision.doc_type === "string"
          ? [parsedVision]
          : [];
      const ofType = (t: string) => rawBookings.filter((b) => b.doc_type === t);

      // Small local helpers — every field lands as a trimmed string capped at a
      // sane length, or null. Never trust the model's null-ness claims blindly,
      // but never invent a value either.
      const str = (v: unknown, max = 300): string | null => {
        const s = typeof v === "string" ? v.trim() : "";
        return s ? s.slice(0, max) : null;
      };
      const isoDateTime = (v: unknown): string | null => {
        const s = typeof v === "string" ? v.trim() : "";
        return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s.slice(0, 16) + ":00" : null;
      };
      const isoDate = (v: unknown): string | null => {
        const s = typeof v === "string" ? v.trim() : "";
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
      };

      // Every flight segment in the document (outbound, return, connection
      // legs), across all flight bookings. Each booking falls back to a lone
      // `data` object if the model answered in the old single-flight shape. A
      // segment with neither a flight number nor both airports is noise and is
      // dropped; an exact repeat (same flight number + departure — the same
      // flight printed on each passenger's page) is kept once. Sorted by
      // departure only when every segment has one, otherwise the model's
      // (already chronological) order is kept.
      let segments: ReturnType<typeof sanitizeScannedFlight>[] = [];
      {
        const rawSegments: unknown[] = ofType("flight").flatMap((b) =>
          Array.isArray(b.segments) && b.segments.length ? (b.segments as unknown[]) : isObj(b.data) ? [b.data] : [],
        );
        const seen = new Set<string>();
        segments = rawSegments
          .filter(isObj)
          .map(sanitizeScannedFlight)
          .filter((s) => s.flight_number || (s.from_airport && s.to_airport))
          .filter((s) => {
            if (!s.flight_number || !s.depart_at) return true;
            const key = `${s.flight_number.replace(/\s+/g, "").toUpperCase()}|${s.depart_at}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        if (segments.every((s) => s.depart_at)) {
          segments.sort((a, b) => (a.depart_at! < b.depart_at! ? -1 : a.depart_at! > b.depart_at! ? 1 : 0));
        }
        segments = segments.slice(0, 8);
      }

      // Hotels and cars, one record each. A record with nothing identifying
      // (no name / provider and no date) is noise and is dropped.
      const hotels = ofType("hotel")
        .map((b) => (isObj(b.data) ? b.data : null))
        .filter(isObj)
        .map((d) => ({
          hotel_name: str(d.hotel_name, 200) ?? "",
          address: str(d.address, 300),
          check_in: isoDate(d.check_in),
          check_out: isoDate(d.check_out),
          booking_ref: str(d.booking_ref, 60),
          phone: str(d.phone, 40),
          url: str(d.url, 500),
          notes: str(d.notes, 500),
        }))
        .filter((h) => h.hotel_name || h.check_in)
        .slice(0, 8);
      const cars = ofType("car")
        .map((b) => (isObj(b.data) ? b.data : null))
        .filter(isObj)
        .map((d) => ({
          provider: str(d.provider, 200),
          pickup_location: str(d.pickup_location, 300),
          dropoff_location: str(d.dropoff_location, 300),
          pickup_at: isoDateTime(d.pickup_at),
          return_at: isoDateTime(d.return_at),
          booking_ref: str(d.booking_ref, 60),
          phone: str(d.phone, 40),
          url: str(d.url, 500),
          notes: str(d.notes, 500),
        }))
        .filter((c) => c.provider || c.pickup_at || c.pickup_location)
        .slice(0, 4);

      // Every booking in the document, in the order flights → hotels → cars.
      const items: { doc_type: "flight" | "hotel" | "car"; data: Record<string, unknown> }[] = [
        ...segments.map((data) => ({ doc_type: "flight" as const, data })),
        ...hotels.map((data) => ({ doc_type: "hotel" as const, data })),
        ...cars.map((data) => ({ doc_type: "car" as const, data })),
      ];

      // `doc_type` / `data` keep their single-booking meaning for callers that
      // read only those (ImportVoucher): the first booking of the type the user
      // picked (`hint`), else the first booking.
      const primary = items.find((it) => it.doc_type === body.hint) ?? items[0] ?? null;
      const finalDocType = (primary?.doc_type ?? "unknown") as "flight" | "hotel" | "car" | "unknown";
      const data = primary?.data ?? null;

      // Trip destination the booking implies ("עיר, מדינה", Hebrew) — optional,
      // only meaningful alongside a recognized booking.
      const destination = finalDocType !== "unknown" ? str(parsedVision?.destination, 80) : null;

      // Travellers named on the booking. The model normalizes the name; this is
      // a deterministic safety net on top (PNR "LAST/FIRST MR" order, stray
      // titles, ALL-CAPS Latin) — it never changes the script the name was
      // printed in. Special-meal code → preference is mapped here, not by the
      // model, so the mapping is exact and auditable.
      const TITLE_TOKEN = /^\(?(MR|MRS|MS|MSTR|MISS|CHD|INF|ADT|DR)\.?\)?$/i;
      const normalizePassengerName = (raw: string): { name: string; marker: "child" | "infant" | null } => {
        let marker: "child" | "infant" | null = null;
        const stripTitles = (part: string) =>
          part
            .split(/\s+/)
            .filter((tok) => {
              if (!TITLE_TOKEN.test(tok)) return true;
              const t = tok.replace(/[().]/g, "").toUpperCase();
              if (t === "CHD") marker = "child";
              if (t === "INF") marker = "infant";
              return false;
            })
            .join(" ");
        let s = raw.replace(/\s+/g, " ").trim();
        if (s.includes("/")) {
          const [last, ...rest] = s.split("/");
          s = `${stripTitles(rest.join(" "))} ${stripTitles(last)}`;
        } else {
          s = stripTitles(s);
        }
        s = s.replace(/\s+/g, " ").trim();
        // ALL-CAPS Latin (no lowercase at all) → Title Case. Hebrew has no case,
        // so a Hebrew name passes through untouched.
        if (/[A-Z]/.test(s) && !/[a-z]/.test(s)) {
          s = s.toLowerCase().replace(/(^|[\s\-'])([a-z])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
        }
        return { name: s.slice(0, 120), marker };
      };
      const MEAL_PREFS: Record<string, string> = {
        KSML: "kosher",
        VGML: "vegetarian",
        VLML: "vegetarian",
        AVML: "vegetarian",
        VJML: "vegetarian",
        VOML: "vegetarian",
      };
      const rawPassengers =
        finalDocType !== "unknown" && Array.isArray(parsedVision?.passengers) ? (parsedVision!.passengers as unknown[]) : [];
      const passengers = rawPassengers
        .map((raw) => {
          const p = (raw ?? {}) as Record<string, unknown>;
          const rawName = str(p.name, 160);
          if (!rawName) return null;
          const { name, marker } = normalizePassengerName(rawName);
          if (!name) return null;
          const type =
            p.type === "adult" || p.type === "child" || p.type === "infant" ? (p.type as string) : marker;
          const mealCode = (str(p.meal_code, 8) ?? "").toUpperCase();
          const pref = MEAL_PREFS[mealCode];
          return {
            name,
            type: type ?? null,
            birth_date: isoDate(p.birth_date),
            preferences: pref ? [pref] : ([] as string[]),
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .slice(0, 12);

      await logRun({
        kind: "generate_voucher",
        tripId: body.trip_id ?? null,
        inputTokens: visionInputTokens,
        outputTokens: visionOutputTokens,
        costUsd: visionCostUsd,
        latencyMs,
        status: "ok",
        errorMessage:
          finalDocType === "unknown"
            ? `unknown_doc: stop=${visionPayload?.stop_reason} blocks=${(visionPayload?.content ?? []).map((b: { type?: string }) => b?.type).join(",")} text=${visionText.slice(0, 300)}`
            : undefined,
      });
      // `items` (every booking in the file), `segments`, `destination` and
      // `passengers` are additive — `doc_type`/`data` stay one booking for any
      // caller that only reads those. `segments` is every flight segment when
      // that booking is a flight, otherwise [].
      const outSegments = finalDocType === "flight" ? segments : [];
      // The day-by-day programme printed in the same document (additive; [] when none).
      const itinerary = sanitizeAgenda(parsedVision?.itinerary);
      return new Response(JSON.stringify({ ok: true, doc_type: finalDocType, data, segments: outSegments, items, destination, passengers, itinerary }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Verify the caller's role on this trip before generating anything
    // (migration 015). The itinerary is editor-level; suggestions, checklist,
    // photos and geocoding (used when a participant adds a suggestion) are
    // participant-level. Viewers can't spend the API budget at all.
    const { data: role } = await supabase.rpc("trip_role", { _trip_id: body.trip_id });
    const allowed = body.kind === "itinerary" ? ["owner", "editor"] : ["owner", "editor", "participant"];
    if (!allowed.includes(role)) {
      return new Response(JSON.stringify({ error: "trip not found" }), {
        status: 404,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // The itinerary plans the trip's real dates (read here under RLS, not taken
    // from the request), optionally one `days` window of them at a time. A bad
    // window is refused before any model call (the reservation is released in
    // finally), so it can't widen what one capped call plans.
    let dayWindow: DayWindow | null = null;
    let tripDestination = "";
    if (body.kind === "itinerary") {
      const { data: dates, error: datesError } = await supabase
        .from("trips")
        .select("destination, start_date, end_date")
        .eq("id", body.trip_id)
        .maybeSingle();
      const tripDates = (dates ?? null) as { destination: string | null; start_date: string | null; end_date: string | null } | null;
      // Unreadable dates: fail closed rather than plan from the request's (the hold is released in finally).
      if (datesError || !tripDates) {
        return new Response(JSON.stringify({ error: "trip not found" }), {
          status: 404,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      body.trip = { ...body.trip, start_date: tripDates.start_date, end_date: tripDates.end_date };
      // #127: the Shabbat lookup geocodes the trip's stored destination (it writes the shared
      // kosher_cache), never the request's. The prompt keeps using the request's, as before.
      tripDestination = (tripDates.destination ?? "").trim().slice(0, 200);
      const parsedWindow = parseDayWindow(body.days, tripDates.start_date, tripDates.end_date);
      if (!parsedWindow.ok) {
        return new Response(JSON.stringify({ error: "bad_window" }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      dayWindow = parsedWindow.window;
    }

    // Used by kind:"geocode" (Nominatim lookup), which needs a Latin-script
    // query — manually-typed titles / destinations are Hebrew. AI-generated
    // items never go through it (their lat/lng come straight from the model —
    // see buildPrompt).
    // Best-effort: a translation failure just falls back to the original
    // (Hebrew) query, which will likely miss — no worse than before, never
    // blocks the response. Gated by the same daily cap as any other LLM
    // call, since unlike its caller this sub-call does cost money.
    const translateHebrewQuery = async (query: string, logKind: string): Promise<string> => {
      if (!/[֐-׿]/.test(query)) return query;
      // Held like every other paid call (#78 phase 3); no hold → no call.
      const held = await takeHold(logKind, initialHoldUsd("geocode"), body.trip_id ?? null);
      if (held === null) return query;
      if (await overDailyCap(supabase, isAnonymous, held)) return query;
      try {
        const start = Date.now();
        const tRes = await callModel({
          // A few words back: bound the output so the call can't cost more than its hold (#78).
          max_tokens: SHORT_ANSWER_MAX_TOKENS,
          output_config: EXTRACTION_OUTPUT_CONFIG,
          messages: [{
            role: "user",
            content: `Translate this Hebrew place/activity name to a short English search phrase (2-5 words, no punctuation, no explanation — just the phrase): "${query}"`,
          }],
        });
        const tLatency = Date.now() - start;
        if (!tRes.ok) {
          console.error("Query translation failed", tRes.status);
          await logCallFailure(logKind, body.trip_id ?? null, tRes, tLatency);
          return query;
        }
        const tPayload = await tRes.json();
        const usage = tPayload?.usage ?? {};
        const inputTokens = Number(usage.input_tokens ?? 0);
        const outputTokens = Number(usage.output_tokens ?? 0);
        const costUsd = callCostUsd(inputTokens, outputTokens);
        const translated = extractText(tPayload).trim();
        await logRun({ kind: logKind, tripId: body.trip_id, inputTokens, outputTokens, costUsd, latencyMs: tLatency, status: "ok" });
        return translated || query;
      } catch (e) {
        console.error("Query translation threw", e);
        return query;
      }
    };

    // `photo` (manual add, "מובילים" picks, itinerary edit): the client sends
    // free text like "<title> <destination>", usually Hebrew. One small LLM
    // call names the exact English Wikipedia article for that place (or NONE),
    // then wikipediaPhoto looks that title up verbatim. Never an error to the
    // client: over the daily cap, NONE, or any failure → { ok: true, image_url: null }.
    // Google Places (migration 017). Only the place ID may be stored under
    // Google's terms, so place_resolve returns an ID for the client to save
    // and place_photo fetches a fresh, short-lived photo URL on every view.
    // Both answer { ok: true, … null } on any miss or failure — the card then
    // shows its ambience photo. Demo sessions never spend Google quota.
    if (body.kind === "place_resolve" || body.kind === "place_photo") {
      const none = (extra: Record<string, unknown>) =>
        new Response(JSON.stringify({ ok: true, ...extra }), { headers: { ...cors, "Content-Type": "application/json" } });
      const googleKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!googleKey || isAnonymous) return none(body.kind === "place_resolve" ? { place_id: null } : { url: null });

      if (body.kind === "place_resolve") {
        const query = (body.query ?? "").trim().slice(0, 300);
        if (!query) return none({ place_id: null });
        try {
          const req: Record<string, unknown> = { textQuery: query, pageSize: 1 };
          if (typeof body.lat === "number" && typeof body.lng === "number") {
            req.locationBias = { circle: { center: { latitude: body.lat, longitude: body.lng }, radius: 3000 } };
          }
          // Field mask "places.id" only = the free "Text Search Essentials (IDs Only)" SKU.
          const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Goog-Api-Key": googleKey, "X-Goog-FieldMask": "places.id" },
            body: JSON.stringify(req),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            console.error("Places text search failed", res.status, (await res.text().catch(() => "")).slice(0, 200));
            return none({ place_id: null });
          }
          const data = await res.json();
          // "" = looked up, no match — stored so the client doesn't ask again.
          return none({ place_id: data?.places?.[0]?.id ?? "" });
        } catch (e) {
          console.error("Places text search threw", e);
          return none({ place_id: null });
        }
      }

      const placeId = (body.place_id ?? "").trim();
      if (!/^[\w-]{10,300}$/.test(placeId)) return none({ url: null });
      // Photo lookups spend the shared Google quota (about 100 a day), so one
      // user can't use it all: each lookup is a cost-0 agent_runs row, counted per UTC day.
      const db = adminDb();
      if (db) {
        const dayStart = new Date();
        dayStart.setUTCHours(0, 0, 0, 0);
        // An active travel agent (migration 022) has their own daily Google limit.
        const [{ count, error }, agent] = await Promise.all([
          db
            .from("agent_runs")
            .select("id", { count: "exact", head: true })
            .eq("user_id", auth.user.id)
            .eq("kind", "google_place_photo")
            .gte("created_at", dayStart.toISOString()),
          db.rpc("agent_limits", { _user_id: auth.user.id }),
        ]);
        // A failed lookup counts as "over": the cap must fail closed.
        if (error || agent.error) return none({ url: null });
        // Approval never lowers an agent below a regular user's photo allowance.
        const perDay = agent.data
          ? Math.max(Number((agent.data as { google_daily: number }).google_daily), PLACE_PHOTOS_PER_USER_PER_DAY)
          : PLACE_PHOTOS_PER_USER_PER_DAY;
        if (!(perDay > (count ?? 0))) return none({ url: null });
        await db.from("agent_runs").insert({ trip_id: body.trip_id ?? null, user_id: auth.user.id, kind: "google_place_photo", cost_usd: 0, status: "ok" });
      }
      try {
        const det = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
          headers: { "X-Goog-Api-Key": googleKey, "X-Goog-FieldMask": "photos" },
          signal: AbortSignal.timeout(8000),
        });
        if (!det.ok) {
          console.error("Place details failed", det.status, (await det.text().catch(() => "")).slice(0, 200));
          return none({ url: null });
        }
        const photo = (await det.json())?.photos?.[0];
        if (!photo?.name) return none({ url: null });
        const media = await fetch(
          `https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=1280&skipHttpRedirect=true`,
          { headers: { "X-Goog-Api-Key": googleKey }, signal: AbortSignal.timeout(8000) },
        );
        if (!media.ok) {
          console.error("Place photo failed", media.status, (await media.text().catch(() => "")).slice(0, 200));
          return none({ url: null });
        }
        const url = (await media.json())?.photoUri;
        const author = photo.authorAttributions?.[0];
        return none({
          url: typeof url === "string" && url.startsWith("https://") ? url : null,
          author: author ? { name: String(author.displayName ?? ""), uri: String(author.uri ?? "") } : null,
          maps_uri: typeof photo.googleMapsUri === "string" ? photo.googleMapsUri : null,
        });
      } catch (e) {
        console.error("Place photo threw", e);
        return none({ url: null });
      }
    }

    if (body.kind === "photo") {
      const query = (body.query ?? "").trim().slice(0, 300);
      // `reason` tells the caller whether a null is a definite answer ("none": no article
      // or no usable photo) or a passing failure ("unavailable": cap, API or network) —
      // the app remembers only definite misses.
      const photoResponse = (image_url: string | null, reason: "found" | "none" | "unavailable" = image_url ? "found" : "none") =>
        new Response(JSON.stringify({ ok: true, image_url, reason }), {
          headers: { ...cors, "Content-Type": "application/json" },
        });
      if (!query) return photoResponse(null);
      // Held like every other paid call (#78 phase 3); no hold → no call.
      const held = await takeHold("generate_photo_title", initialHoldUsd("photo"), body.trip_id ?? null);
      if (held === null) return photoResponse(null, "unavailable");
      if (await overDailyCap(supabase, isAnonymous, held)) return photoResponse(null, "unavailable");
      const isDestination = body.scope === "destination";
      try {
        const start = Date.now();
        const tRes = await callModel({
          // A few words back: bound the output so the call can't cost more than its hold (#78).
          max_tokens: SHORT_ANSWER_MAX_TOKENS,
          output_config: EXTRACTION_OUTPUT_CONFIG,
          messages: [{
            role: "user",
            content: isDestination
              ? `Trip destination (may be in Hebrew, may list several places): "${query}"

Reply with ONLY the exact title of one English Wikipedia article whose lead image is a photograph that shows this destination — no explanation, no quotes, no URL.
- A city or town: the city's own article (e.g. "Rome").
- Several places: the first one.
- A country, island group or large region: its most iconic landmark or city (e.g. "Mount Fuji" for Japan, "Santorini" for Greece) — never the country's own article, whose lead image is a flag or a map.
Reply with the single word NONE only if you cannot tell which place this is.`
              : `Place (may be in Hebrew, usually followed by the trip destination): "${query}"

Reply with ONLY the exact title of the English Wikipedia article about this specific place — no explanation, no quotes, no URL.
Reply with the single word NONE if you are not confident an English Wikipedia article exists for exactly this place (most restaurants, cafes, shops, hotels, tours and generic activities have none).
Never answer with the article of the surrounding city, region or country — e.g. not "Paphos" for a restaurant in Paphos. In that case answer NONE.`,
          }],
        });
        const tLatency = Date.now() - start;
        if (!tRes.ok) {
          console.error("Wikipedia title lookup failed", tRes.status);
          await logCallFailure("generate_photo_title", body.trip_id ?? null, tRes, tLatency);
          return photoResponse(null, "unavailable");
        }
        const tPayload = await tRes.json();
        const usage = tPayload?.usage ?? {};
        const inputTokens = Number(usage.input_tokens ?? 0);
        const outputTokens = Number(usage.output_tokens ?? 0);
        const costUsd = callCostUsd(inputTokens, outputTokens);
        const title = parseWikipediaTitle(extractText(tPayload));
        const photo: { url: string | null; fail?: string; cached?: boolean } = title
          ? await wikipediaPhoto(title)
          : { url: null, fail: "none" };
        await logRun({
          kind: "generate_photo_title",
          tripId: body.trip_id,
          inputTokens,
          outputTokens,
          costUsd,
          latencyMs: tLatency,
          status: "ok",
          errorMessage: `diag: title=${title ?? "NONE"} photo=${photo.url ? (photo.cached ? "cached" : "found") : photo.fail}`,
        });
        // Wikipedia being down or slow isn't an answer; no article / no usable photo is.
        const passing = !photo.url && /^(http_|exception)/.test(photo.fail ?? "");
        return photoResponse(photo.url, photo.url ? "found" : passing ? "unavailable" : "none");
      } catch (e) {
        console.error("Wikipedia title lookup threw", e);
        return photoResponse(null, "unavailable");
      }
    }

    // `geocode` has no LLM call of its own (just a Nominatim lookup plus the
    // Hebrew-translation sub-call), handled early, exempt from the daily cap above.
    if (body.kind === "geocode") {
      const query = await translateHebrewQuery((body.query ?? "").trim(), "generate_geocode_translate");
      const coords = await geocodeWithNominatim(query);
      return new Response(JSON.stringify({ ok: true, lat: coords?.lat ?? null, lng: coords?.lng ?? null }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // What this trip already has in the target table — feeds the prompt's
    // "don't repeat" list, the duplicate-title filter and the shared-photo
    // check below, so pressing the AI button again adds new places instead of
    // the same ones twice. Caller's JWT (RLS applies; ownership verified
    // above). A failed read only means no dedupe context — never a failed run.
    let existing: ExistingRow[] = [];
    try {
      if (body.kind === "suggestions") {
        const { data } = await supabase
          .from("suggestions")
          .select("title, image_url, kind")
          .eq("trip_id", body.trip_id)
          .order("created_at", { ascending: true })
          .limit(1000);
        existing = (data ?? []) as ExistingRow[];
      } else if (body.kind === "itinerary") {
        const { data } = await supabase
          .from("itinerary_items")
          .select("title, image_url, day_date, start_time, category")
          .eq("trip_id", body.trip_id)
          .order("day_date", { ascending: true })
          .order("start_time", { ascending: true, nullsFirst: false })
          .limit(1000);
        existing = (data ?? []) as ExistingRow[];
      }
    } catch (e) {
      console.error("Existing rows lookup threw", e);
      existing = [];
    }
    existing = existing.filter((r) => typeof r.title === "string" && r.title.trim() !== "");

    // The trip's own stays and flights, read here under the caller's RLS (never
    // taken from the request body): the itinerary follows where the traveller
    // sleeps and when they land / fly home. A failed read means no booking
    // context, as before — never a failed run.
    const bookings: Bookings = { stays: [], flights: [] };
    if (body.kind === "itinerary" || body.kind === "suggestions") {
      try {
        const [stays, flights] = await Promise.all([
          supabase.from("stays").select("hotel_name, address, check_in, check_out").eq("trip_id", body.trip_id).limit(50),
          body.kind === "itinerary"
            ? supabase.from("flights").select("direction, from_airport, to_airport, depart_at, arrive_at, depart_local, arrive_local").eq("trip_id", body.trip_id).limit(50)
            : Promise.resolve({ data: [] }),
        ]);
        bookings.stays = (stays.data ?? []) as StayRow[];
        bookings.flights = (flights.data ?? []) as FlightRow[];
      } catch (e) {
        console.error("Bookings lookup threw", e);
      }
    }

    // A window that falls wholly outside the days the traveller is there
    // (before landing, after flying home) has nothing to plan: no model call.
    if (
      dayWindow &&
      !clipToWindow(tripDays(body.trip.start_date, body.trip.end_date, bookings.flights, body.time_zone), body.trip.start_date, dayWindow).length
    ) {
      return new Response(JSON.stringify({ ok: true, inserted: 0, skipped: "no_days" }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // #127: a trip where someone keeps Shabbat (the "kosher" preference, as on the itinerary
    // screen) gets that day's Shabbat window in the prompt and a check on every row below.
    // Any other trip skips all of it: no lookup, same prompt, same rows.
    const observant = keepsShabbat(body.participants);
    const shabbatPlan: ShabbatPlan | null =
      observant && body.kind === "itinerary"
        ? await loadShabbatPlan(adminDb(), tripDestination, body.trip.start_date, body.trip.end_date)
        : null;

    const runStart = Date.now();
    const llm = await callModel({
      model: modelFor(body.kind),
      messages: [{ role: "user", content: buildPrompt(body, existing, bookings, dayWindow, shabbatPlan) }],
    });
    const latencyMs = Date.now() - runStart;

    if (!llm.ok) {
      const detail = await logCallFailure(`generate_${body.kind}`, body.trip_id, llm, latencyMs);
      return new Response(JSON.stringify({ error: "llm_failed", detail }), {
        status: 502,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const payload = await llm.json();
    const usage = payload?.usage ?? {};
    const inputTokens = Number(usage.input_tokens ?? 0);
    const outputTokens = Number(usage.output_tokens ?? 0);
    const costUsd = callCostUsd(inputTokens, outputTokens);
    // The real cost is on the row before parsing, photo lookups and the inserts
    // below, any of which may throw (#78 phase 3).
    await settleCost({ kind: `generate_${body.kind}`, inputTokens, outputTokens, costUsd, latencyMs });

    const text = extractText(payload);
    const parsed = extractJson(text);
    const items = Array.isArray(parsed?.items) ? parsed!.items : [];
    // Diagnostics recorded on the agent_runs row (status stays "ok"): how many
    // JSON blocks came back, how many items survived into rows, and how photo
    // lookups went — enough to tell a parsing loss from a model or photo issue.
    const jsonBlocks = extractJsonObjects(text).length;
    let photoStats = "";
    if (items.length === 0) {
      await logRun({
        kind: `generate_${body.kind}`,
        tripId: body.trip_id,
        inputTokens,
        outputTokens,
        costUsd,
        latencyMs,
        status: "ok",
        errorMessage: `empty_result: stop=${payload?.stop_reason} blocks=${(payload?.content ?? []).map((b: { type?: string }) => b?.type).join(",")} text=${text.slice(0, 300)}`,
      });
      return new Response(JSON.stringify({ error: "no_items", inserted: 0 }), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    let inserted = 0;
    let dupStats = "";
    // #127 diagnostics: Shabbat rows dropped / kosher claims fixed (only on trips that keep Shabbat).
    let guardStats = "";

    // Both AI-generated kinds get one Wikipedia lookup per item, keyed off the
    // model's own `wikipedia_title` — the exact article about that place (see
    // WIKIPEDIA_TITLE_RULE). An item with no title gets no lookup and no photo:
    // no guessing from the Hebrew title, no search. allSettled means a slow or
    // failed lookup for one item can never fail the whole insert — it just
    // leaves that row's image_url null.
    const photoUrlAt = (results: PromiseSettledResult<{ url: string | null; fail?: string }>[], idx: number): string | null => {
      const r = results[idx];
      return r?.status === "fulfilled" ? r.value.url : null;
    };
    // `skip` marks items that aren't a place (general tips, free time,
    // transport) — no photo lookup for those.
    const lookupPhotos = async (list: Record<string, unknown>[], skip: (i: Record<string, unknown>) => boolean) => {
      const titles = list.map((i) => (skip(i) ? null : parseWikipediaTitle(i.wikipedia_title)));
      const results = await Promise.allSettled(
        list.map(async (_i, idx): Promise<{ url: string | null; fail?: string; cached?: boolean }> => {
          const title = titles[idx];
          return title ? wikipediaPhoto(title) : { url: null };
        }),
      );
      const skipped = list.filter(skip).length;
      const noTitle = titles.filter((t, idx) => !t && !skip(list[idx])).length;
      const found = results.filter((r) => r.status === "fulfilled" && r.value.url).length;
      const cached = results.filter((r) => r.status === "fulfilled" && r.value.cached).length;
      const firstFail = results
        .map((r) => (r.status === "fulfilled" ? r.value.fail : `rejected:${String(r.reason).slice(0, 60)}`))
        .find((f) => f);
      photoStats = `photos=${found}/${list.length - skipped} cached=${cached} no_title=${noTitle} skipped=${skipped}${firstFail ? ` first_fail=${firstFail}` : ""}`;
      return results;
    };

    // Safety net behind the prompt's "don't repeat" list: drop a generated
    // item whose duplicate key matches an existing row of this table or an
    // earlier item in this batch. The key is the normalized title, except in
    // the itinerary where meals, free time and transport legitimately repeat
    // day to day ("ארוחת בוקר במלון"), so those are unique per day only; a
    // place or activity stays unique across the whole trip.
    const dupKey = (r: { title: string; day_date?: string | null; category?: string | null }): string => {
      const t = normalizeTitle(r.title);
      if (!t) return "";
      const perDay = body.kind === "itinerary" && (r.category === "food" || r.category === "free" || r.category === "transport");
      return perDay ? `${r.day_date ?? ""}|${t}` : t;
    };
    const dropDuplicates = <T extends { row: { title: string; day_date?: string | null; category?: string | null } }>(list: T[]): T[] => {
      const seen = new Set(existing.map(dupKey).filter(Boolean));
      return list.filter(({ row }) => {
        const key = dupKey(row);
        if (!key) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };

    // One photo per place: if an image URL is already used — by an existing
    // row of this table or an earlier row of this batch — for a DIFFERENT
    // normalized title, this row's copy is a misleading repeat, so it falls
    // back to no photo. The same place may share a photo across tables
    // (suggestions vs itinerary) since each table is checked on its own.
    const clearSharedPhotos = <R extends { title: string; image_url: string | null }>(rows: R[]): { rows: R[]; cleared: number } => {
      const owner = new Map<string, string>();
      for (const r of existing) {
        if (r.image_url && !owner.has(r.image_url)) owner.set(r.image_url, normalizeTitle(r.title));
      }
      let cleared = 0;
      const out = rows.map((r) => {
        if (!r.image_url) return r;
        const key = normalizeTitle(r.title);
        const prev = owner.get(r.image_url);
        if (prev === undefined) {
          owner.set(r.image_url, key);
          return r;
        }
        if (prev === key) return r;
        cleared++;
        return { ...r, image_url: null };
      });
      return { rows: out, cleared };
    };

    // Every generated item was a duplicate (or otherwise unusable): same
    // response as the empty-reply path, but the diagnostics say which it was.
    const noNewItems = async (reason: string, dupDropped: number) => {
      await logRun({
        kind: `generate_${body.kind}`,
        tripId: body.trip_id,
        inputTokens,
        outputTokens,
        costUsd,
        latencyMs,
        status: "ok",
        errorMessage: `diag: ${reason} stop=${payload?.stop_reason} json_blocks=${jsonBlocks} items=${items.length} dup_dropped=${dupDropped} existing=${existing.length} rows=0`,
      });
      return new Response(JSON.stringify({ error: "no_items", inserted: 0 }), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    };

    // The model's own best-guess coordinates (see buildPrompt) — no extra
    // latency or cost, since it's part of the same LLM call already made.
    // Not survey-grade, same precision bar as this app's existing map_url
    // (a Google-Maps search link) — good enough for a map pin.
    const latOf = (raw: unknown): number | null => {
      const v = (raw as Record<string, unknown>).lat;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    };
    const lngOf = (raw: unknown): number | null => {
      const v = (raw as Record<string, unknown>).lng;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    };

    // Order for both kinds: build + validate rows, drop duplicates, then look
    // up photos only for the survivors, then clear photos shared between places.
    if (body.kind === "suggestions") {
      const built = items.map((raw) => {
        const i = raw as Record<string, unknown>;
        return {
          raw: i,
          row: {
            trip_id: body.trip_id,
            kind: ["attraction", "restaurant", "tip", "gear"].includes(String(i.kind)) ? String(i.kind) : "attraction",
            title: String(i.title ?? "").slice(0, 300),
            description: i.description ? String(i.description) : null,
            tags: Array.isArray(i.tags) ? (i.tags as unknown[]).map(String).slice(0, 8) : [],
            age_min: typeof i.age_min === "number" ? i.age_min : null,
            age_max: typeof i.age_max === "number" ? i.age_max : null,
            price_level: i.price_level ? String(i.price_level) : null,
            lat: latOf(i),
            lng: lngOf(i),
          },
        };
      }).filter(({ row }) => row.title);
      let kept = dropDuplicates(built);
      const dupDropped = built.length - kept.length;
      if (!kept.length) return await noNewItems(dupDropped ? "all_duplicates" : "no_valid_rows", dupDropped);
      // #127: no "כשר" without a source, for a trip that keeps kosher (the prompt already asks).
      if (observant) {
        let kosherFixed = 0;
        kept = kept.map((k) => {
          const n = neutralizeKosherRow(k.row);
          if (n.changed) kosherFixed++;
          return { ...k, row: n.row };
        });
        if (kosherFixed) guardStats = ` kosher_fixed=${kosherFixed}`;
      }
      const photoResults = await lookupPhotos(kept.map((k) => k.raw), (i) => i.kind === "tip" || i.kind === "gear");
      const { rows, cleared } = clearSharedPhotos(kept.map((k, idx) => ({ ...k.row, image_url: photoUrlAt(photoResults, idx) })));
      const { error } = await supabase.from("suggestions").insert(rows);
      if (error) throw error;
      inserted = rows.length;
      dupStats = `dup_dropped=${dupDropped} photo_dup_cleared=${cleared} existing=${existing.length}`;
    } else if (body.kind === "itinerary") {
      // Rows outside this call's window are dropped like rows outside the trip.
      const tripDayList = clipToWindow(
        tripDays(body.trip.start_date, body.trip.end_date, bookings.flights, body.time_zone),
        body.trip.start_date,
        dayWindow,
      );
      const flightTimes = flightWindow(bookings.flights, body.time_zone);
      const built = items.map((raw, idx) => {
        const i = raw as Record<string, unknown>;
        return {
          raw: i,
          row: {
            trip_id: body.trip_id,
            day_date: String(i.day_date ?? body.trip.start_date ?? new Date().toISOString().slice(0, 10)),
            start_time: i.start_time ? String(i.start_time) : null,
            title: String(i.title ?? "").slice(0, 300),
            description: i.description ? String(i.description) : null,
            category: ["activity", "food", "transport", "flight", "hotel", "free"].includes(String(i.category))
              ? String(i.category)
              : "activity",
            location: i.location ? String(i.location) : null,
            sort_order: idx,
            lat: latOf(i),
            lng: lngOf(i),
          },
        };
      })
        .filter(({ row }) => row.title && /^\d{4}-\d{2}-\d{2}$/.test(row.day_date))
        // Backstop for the prompt's booking rules: nothing on a day the traveller isn't there,
        // before landing, or after take-off home.
        .filter(({ row }) => !outsideTrip(row, tripDayList, flightTimes));
      let kept = dropDuplicates(built);
      const dupDropped = built.length - kept.length;
      // #127: the code-side check behind the prompt. Drops what a Shabbat observer can't do inside
      // Shabbat / yom tov and takes "כשר" without a source out of the rest.
      if (shabbatPlan) {
        const guarded = guardShabbatRows(kept, shabbatPlan);
        kept = guarded.items;
        guardStats = ` shabbat_dropped=${guarded.shabbatDropped} kosher_fixed=${guarded.kosherFixed}${shabbatPlan.estimated ? " shabbat_estimated" : ""}`;
        if (!kept.length && guarded.shabbatDropped) return await noNewItems("all_shabbat", dupDropped);
      }
      if (!kept.length) return await noNewItems(dupDropped ? "all_duplicates" : "no_valid_rows", dupDropped);
      const photoResults = await lookupPhotos(kept.map((k) => k.raw), (i) => i.category === "transport" || i.category === "free");
      const { rows, cleared } = clearSharedPhotos(kept.map((k, idx) => ({ ...k.row, image_url: photoUrlAt(photoResults, idx) })));
      const { error } = await supabase.from("itinerary_items").insert(rows);
      if (error) throw error;
      inserted = rows.length;
      dupStats = `dup_dropped=${dupDropped} photo_dup_cleared=${cleared} existing=${existing.length}`;
    } else {
      const rows = items.map((raw, idx) => {
        const i = raw as Record<string, unknown>;
        return {
          trip_id: body.trip_id,
          title: String(i.title ?? "").slice(0, 300),
          is_shared: i.is_shared !== false,
          sort_order: idx,
        };
      }).filter((r) => r.title);
      const { error } = await supabase.from("checklist_items").insert(rows);
      if (error) throw error;
      inserted = rows.length;
    }

    await logRun({
      kind: `generate_${body.kind}`,
      tripId: body.trip_id,
      inputTokens,
      outputTokens,
      costUsd,
      latencyMs,
      status: "ok",
      errorMessage: `diag: stop=${payload?.stop_reason} json_blocks=${jsonBlocks} items=${items.length} rows=${inserted}${dupStats ? ` ${dupStats}` : ""}${guardStats}${photoStats ? ` ${photoStats}` : ""}`,
    });
    return new Response(JSON.stringify({ ok: true, inserted }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    // Too little time left for a paid call: none was made, finally drops the hold.
    if (e instanceof DeadlineError) {
      return new Response(JSON.stringify({ error: "deadline" }), {
        status: 503,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown" }), {
      status: 500,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } finally {
    // An unsettled hold had no paid call behind it (or one whose error path
    // already rewrote it): drop it. A settled one carries a real cost: keep it.
    if (reservation && !reservation.settled) await adminDb()?.from("agent_runs").delete().eq("id", reservation.id);
  }
});
