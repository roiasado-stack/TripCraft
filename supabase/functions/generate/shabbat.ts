/**
 * Shabbat-aware planning for AI itineraries (#127).
 *
 * A trip "keeps Shabbat" when a participant has the "kosher" preference, the same signal that
 * turns on the candle-lighting row and the "⚠ בשבת" marker in ItineraryTab. For such a trip:
 *   - the itinerary prompt gets the Shabbat / yom tov window of each planned day (Hebcal via
 *     ask/kosher.ts, the same cache and numbers the itinerary screen shows) and a kosher rule;
 *   - every generated row is checked here before it is saved: travel, paid entry, shopping,
 *     restaurants and the like inside the window are dropped, and "כשר" written without a source
 *     is taken out and replaced by "לבדוק כשרות".
 * A trip with no such participant never reaches any of this: the prompt and the rows are untouched.
 *
 * `shabbatConflict` is the single rule for "this item falls on Shabbat", shared with the
 * ItineraryTab marker so the screen and the server agree.
 *
 * Pure (no imports; the network lookup is in shabbat-lookup.ts), so ItineraryTab imports it too.
 * Unit-tested from src/lib/generate-shabbat.test.ts.
 */

/** One date's Shabbat / yom tov times at the destination (ask/kosher.ts ShabbatDay). */
export type ShabbatDayTimes = {
  date: string;
  /** Local "HH:MM" at the destination. */
  candles: string | null;
  havdalah: string | null;
  /** Hebrew yom tov name, if one falls on this date. */
  holiday: string | null;
  /** Shabbat or yom tov: restricted until havdalah (all day when there is no havdalah). */
  restricted: boolean;
};

/** What the itinerary call knows about Shabbat on this trip. */
export type ShabbatPlan = {
  days: ShabbatDayTimes[];
  /** No real times (destination not found, Hebcal down): Fridays from FALLBACK_CANDLES, Saturdays all day. */
  estimated: boolean;
};

/** Friday cut-off when the real candle-lighting time is unknown: early on purpose (winter, far north). */
export const FALLBACK_CANDLES = "15:00";
const MAX_DAYS = 60;
/**
 * Day lines the prompt lists at most. The itinerary's cost hold assumes its prompt stays under
 * ~20k tokens (cost-hold.ts); 20 lines keep this block near 1k tokens even for a crafted
 * whole-trip request (the app plans long trips in windows of a few days). Days past the cap are
 * still covered by the general rule and by guardShabbatRows.
 */
export const MAX_SHABBAT_PROMPT_LINES = 20;

/** True when someone on the trip keeps kosher, which is how the app marks Shabbat observance. */
export function keepsShabbat(participants: { preferences?: string[] | null }[] | null | undefined): boolean {
  return (participants ?? []).some((p) => Array.isArray(p?.preferences) && p.preferences.includes("kosher"));
}

/**
 * Whether an item falls inside Shabbat / yom tov: on a restricted day, any time before havdalah
 * (or all day, when it runs into a second day); on an erev, from candle lighting. An item with no
 * time on a restricted day counts.
 */
export function shabbatConflict(day: ShabbatDayTimes | undefined, startTime: string | null): boolean {
  if (!day) return false;
  const t = startTime?.slice(0, 5) ?? null;
  if (day.restricted) return !(day.havdalah && t && t >= day.havdalah);
  return !!(day.candles && t && t >= day.candles);
}

/* ------------------------------------------------------------- dates */

function parseIsoDay(s: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(t) ? t : null;
}

function isoOf(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

const WEEKDAY_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

function weekdayOf(date: string): number | null {
  const t = parseIsoDay(date);
  return t === null ? null : new Date(t).getUTCDay();
}

/** The estimate used when real times are missing: Friday from FALLBACK_CANDLES, Saturday all day. */
export function estimatedShabbatDays(startDate: string | null, endDate: string | null): ShabbatDayTimes[] {
  const s = parseIsoDay(startDate);
  const e = parseIsoDay(endDate);
  if (s === null || e === null || e < s) return [];
  const out: ShabbatDayTimes[] = [];
  for (let t = s, n = 0; t <= e && n < MAX_DAYS; t += 86_400_000, n++) {
    const wd = new Date(t).getUTCDay();
    if (wd === 5) out.push({ date: isoOf(t), candles: FALLBACK_CANDLES, havdalah: null, holiday: null, restricted: false });
    if (wd === 6) out.push({ date: isoOf(t), candles: null, havdalah: null, holiday: null, restricted: true });
  }
  return out;
}

/* ------------------------------------------------------------ prompt */

/**
 * The itinerary prompt's Shabbat and kosher requirements for the planned `days`, as extra
 * "דרישות" lines (each starting with "\n- "). Only ever called for a trip that keeps Shabbat.
 */
export function shabbatPromptLines(plan: ShabbatPlan, days: string[]): string {
  const planned = new Set(days);
  const dayLines = plan.days
    .filter((d) => planned.has(d.date))
    .map((d) => {
      const wd = weekdayOf(d.date);
      const label = `${d.date} (${wd === null ? "" : WEEKDAY_HE[wd]}${d.holiday ? `, ${d.holiday}` : ""})`;
      if (d.restricted) {
        return d.havdalah
          ? `  ${label}: שבת/חג עד ההבדלה ב-${d.havdalah} — עד אז רק פריטים מותרים בשבת, ואחרי ההבדלה מותר הכול.`
          : `  ${label}: שבת/חג כל היום${plan.estimated ? ", עד צאת השבת" : ""} — רק פריטים מותרים בשבת.`;
      }
      if (d.candles) {
        return plan.estimated
          ? `  ${label}: זמן כניסת השבת ביעד לא ידוע — סיים פעילויות ונסיעות עד 14:00. מ-${d.candles} כבר נחשב שבת.`
          : `  ${label}: הדלקת נרות ב-${d.candles} — מהשעה הזו זו שבת. סיים פעילויות ונסיעות לפחות שעה לפני.`;
      }
      return "";
    })
    .filter(Boolean);
  const more = dayLines.length > MAX_SHABBAT_PROMPT_LINES;
  if (more) dayLines.splice(MAX_SHABBAT_PROMPT_LINES, dayLines.length, "  ובכל שבת וחג נוספים בימים שאתה מתכנן — אותו כלל.");

  const lines: string[] = [];
  if (dayLines.length) {
    lines.push(
      `- שמירת שבת: בטיול יש משתתף ששומר שבת וכשרות. בזמני השבת והחג שלהלן אל תשבץ שום דבר שאסור בשבת: נסיעה בכל כלי תחבורה (מונית, רכבת, אוטובוס, מטרו, סירה, רכבל), טיסות והעברות, כניסה בתשלום (מוזיאונים, אטרקציות, סיורים מודרכים), קניות ושווקים, מסעדות ובתי קפה, הופעות והשכרת ציוד. שעות לפי השעון המקומי ביעד:
${dayLines.join("\n")}`,
      `- בזמן השבת והחג תכנן 2-4 פריטים מותרים בלבד: תפילה בבית כנסת או בבית חב״ד, סעודות שבת שהוזמנו ושולמו מראש (במלון או בבית חב״ד), הליכה ברגל בסביבת המלון בלי כניסה בתשלום, ומנוחה. הגעה לשדה ומעבר בין ערים רק לפני כניסת השבת או אחרי ההבדלה.`,
    );
  }
  lines.push(
    `- כשרות: לעולם אל תכתוב שמקום, מסעדה או ארוחה "כשרים", ואל תמליץ על מסעדה כשרה בשמה — אין לך מקור מאומת לכשרות. כתוב "לבדוק כשרות" במקום זה.`,
  );
  return lines.map((l) => `\n${l}`).join("");
}

/* ------------------------------------------------------------ kosher */

// A Hebrew word may carry the prefixes ו / ש / ה ב ל מ כ. Matched as whole words (no letter
// before or after), so "שוקולד" is not "שוק" and "מורכב" is not "רכב".
const PREFIX = "ו?ש?[הבלמכ]?";
const wordRe = (alts: string, flags = "u") => new RegExp(`(?<!\\p{L})${PREFIX}(?:${alts})(?!\\p{L})`, flags);

// "כשר"/"כשרה"/"כשרים"/"כשרות", with a "לא" before or "(ל)מהדרין" after, as one claim.
const KOSHER_CLAIM = new RegExp(
  `(?:(?<!\\p{L})לא\\s+)?(?<!\\p{L})${PREFIX}(?:כשר(?:ה|ים|ות)?|kosher)(?!\\p{L})(?:\\s+(?:ל?מהדרין|מלאה?)(?!\\p{L}))?`,
  "giu",
);
// Telling the traveller to check is the wanted wording, not a claim.
const KOSHER_CHECK = /(?<!\p{L})(?:ל?בדוק|לוודא|לברר|בדיקת|בדקו|ודאו)\s+(?:את\s+)?ה?כשרות(?!\p{L})/gu;

export const KOSHER_CHECK_NOTE = "לבדוק כשרות ותעודת השגחה במקום.";

function tidy(s: string): string {
  return s
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,.;:!?)])/g, "$1")
    .replace(/([,;:])(?:\s*[,;])+/g, "$1")
    .replace(/(\s[-\u2013\u2014])(?:\s+[-\u2013\u2014])+(?=\s)/g, "$1") // "שוק - - ליד הגטו"
    .replace(/\s+[-\u2013\u2014]\s*(?=[,;:.])/g, "") // "מסעדה -, ליד הגטו"
    .replace(/,\s*(?=\()/g, " ") // "מסעדה, (חלבי)" // two removed claims side by side leave ",," or ":,"
    .replace(/([(])\s+/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "")
    .trim();
}

// Someone who keeps kosher ("מקפידים על אוכל כשר", "שומרי כשרות", "משפחה ששומרת כשרות") is not a
// claim about a place.
const OBSERVER = new RegExp(`(?<!\\p{L})${PREFIX}(?:מקפיד(?:ה|ים|ות)?|שומר(?:ת|ים|ות|י)?|מי)(?!\\p{L})`, "u");
// …but a place that "keeps kosher" ("מסעדה ששומרת כשרות") is a claim about that place.
const PLACE = new RegExp(`(?<!\\p{L})${PREFIX}(?:מסעד(?:ה|ת|ות)|מלון|בית|בתי|מקום|מקומות|שוק|שווקים|מאפי(?:ה|ית)|פיצרי(?:ה|ית)|קייטרינג|מטבח|דוכן|שף)(?!\\p{L})`, "u");
const CLAUSE_END = /[,.;:!?()\n\u2013\u2014]|\s-\s/; // " - " too: "בית חב״ד - כשרות מלאה"

/**
 * Whether the match at `index` says a place or meal IS kosher. "כשר / כשרה / כשרים" are adjectives
 * and claim, unless the clause is about someone who keeps kosher. "כשרות" is the noun ("מקפידים על
 * כשרות", "תעודת כשרות") and claims only right after a feminine plural ("מסעדות כשרות").
 */
function isKosherClaim(text: string, index: number, match: string): boolean {
  if (/מהדרין/u.test(match)) return true;
  const clauses = text.slice(0, index).split(CLAUSE_END);
  // Empty pieces between two separators ("הרבנות.\nכשרות מלאה") don't count as a clause.
  while (clauses.length > 2 && !clauses[clauses.length - 2].trim()) clauses.splice(clauses.length - 2, 1);
  const clause = clauses.pop() ?? "";
  const prevWords = clause.trim().split(/\s+/).filter(Boolean);
  const near = prevWords.slice(-4);
  const obs = near.findIndex((w) => OBSERVER.test(w));
  if (obs >= 0) return PLACE.test(near[obs - 1] ?? ""); // a place that keeps kosher is a claim
  const core = /כשר(?:ה|ים|ות)?|kosher/iu.exec(match)?.[0] ?? "";
  if (core !== "כשרות") return true; // the adjectives
  if (/^ו?ש?ב/u.test(match.replace(/^לא\s+/u, ""))) return true; // "ארוחה בכשרות …"
  const prev = prevWords[prevWords.length - 1] ?? "";
  // "כשרות מלאה" grades a place when it follows the place, or opens a clause right after one that
  // names a place ("מסעדה בהשגחת הרבנות, כשרות מלאה"). "דורשים כשרות מלאה", "מקפידים - כשרות
  // מלאה" and "דרישות: כשרות מלאה" are about the traveller.
  // "כשרות מלאה נדרשת" is a requirement wherever it stands.
  const required = /^\s*(?:נדרש|נדרשת|נדרשים|דרושה|דרוש|חובה)(?!\p{L})/u.test(text.slice(index + match.length));
  if (/מלאה?$/u.test(match) && !required) {
    if (PLACE.test(prev)) return true;
    const before = (clauses.pop() ?? "").trim().split(/\s+/).filter(Boolean);
    if (prevWords.length === 0 && before.some((w) => PLACE.test(w)) && !before.some((w) => OBSERVER.test(w))) return true;
  }
  const prev2 = prevWords[prevWords.length - 2] ?? "";
  if (/ות$/u.test(prev) || /^ו?(?:עם|בעל|בעלת|בעלי)$/u.test(prev)) return true; // "מסעדות כשרות", "עם כשרות"
  // "תעודת / השגחת כשרות" belongs to a place only when attached to one ("בית חב״ד עם תעודת כשרות").
  if (/^ו?ב?(?:תעודת|השגחת)$/u.test(prev)) return /^ו?(?:עם|בעל|בעלת|בעלי)$/u.test(prev2) || PLACE.test(prev2);
  return false;
}

const CLAIM_LEAD = new RegExp(
  `(?:\\s+ו?ש?(?:עם|בעל|בעלת|בעלי|ב?תעודת|ב?השגחת|על|שומר(?:ת|ים|ות)?|מקפיד(?:ה|ים|ות)?))+\\s*$`,
  "u",
);

// A named supervising body is a kosher claim without the word "כשר" ("בהשגחת הרבנות", "בהשגחת
// בד״ץ", "בהשגחת הרב לוי", "בהשגחת הרב של העיר"). A word after "הרב" is a name only if it isn't
// "של" or a ה-word, so "הרב המקומי" isn't cut in half. Only known bodies, so "בהשגחת מציל" is left alone.
const SUPERVISION_CLAIM = new RegExp(
  `(?<!\\p{L})ו?ש?(?:ב|תחת\\s+)?השגחת\\s+(?:ה?רבנות(?:\\s+(?:ה?ראשית|ה?מקומית))?|בד[״"]?ץ|ה?רב(?:\\s+ה?(?:ראשי|מקומי))?\\s+של\\s+ה?\\p{L}+|ה?רב\\s+ה?(?:ראשי|מקומי)|ה?רב\\s+(?!(?:של|ה)\\p{L}*(?!\\p{L}))\\p{L}+|חב[״"]ד|OU)(?!\\p{L})`,
  "gu",
);
// …unless the sentence tells the traveller to check it ("לוודא שהמסעדה בהשגחת הרבנות").
const CHECK_BEFORE = /(?<!\p{L})(?:ל?בדוק|לוודא|לברר|בדקו|ודאו|לשאול|שאלו|אם)(?!\p{L})/u;

/** `text` with every unsourced kosher claim removed; `changed` says whether there was one. */
export function stripKosherClaims(text: string): { text: string; changed: boolean } {
  const masked = text.replace(KOSHER_CHECK, (m) => "\u0000".repeat(m.length));
  const claims: { index: number; length: number }[] = [];
  for (const m of masked.matchAll(KOSHER_CLAIM)) {
    if (isKosherClaim(masked, m.index ?? 0, m[0])) claims.push({ index: m.index ?? 0, length: m[0].length });
  }
  for (const m of masked.matchAll(SUPERVISION_CLAIM)) {
    const clause = masked.slice(0, m.index).split(CLAUSE_END).pop() ?? "";
    if (!CHECK_BEFORE.test(clause)) claims.push({ index: m.index ?? 0, length: m[0].length });
  }
  if (claims.length === 0) return { text, changed: false };
  claims.sort((a, b) => a.index - b.index);
  let out = "";
  let last = 0;
  for (const c of claims) {
    if (c.index < last) continue; // overlaps a claim already removed
    // The words that only tie the claim to its place go with it ("עם תעודת", "שומרת", "מקפידה על").
    const lead = CLAIM_LEAD.exec(text.slice(last, c.index));
    out += text.slice(last, c.index - (lead?.[0].length ?? 0));
    last = c.index + c.length;
  }
  out += text.slice(last);
  return { text: tidy(out), changed: true };
}

/**
 * The row with "כשר" claims taken out of its text fields (and kosher tags dropped), and the
 * "לבדוק כשרות" note added to its description once. A row with no claim is returned as is.
 */
export function neutralizeKosherRow<
  R extends { title: string; description: string | null; location?: string | null; tags?: string[] },
>(row: R): { row: R; changed: boolean } {
  const title = stripKosherClaims(row.title);
  const description = row.description === null ? null : stripKosherClaims(row.description);
  const location = row.location == null ? null : stripKosherClaims(row.location);
  const tags = row.tags?.map((t) => stripKosherClaims(t));
  const changed = title.changed || !!description?.changed || !!location?.changed || !!tags?.some((t) => t.changed);
  if (!changed) return { row, changed: false };

  const desc = description?.text ?? "";
  const next: R = {
    ...row,
    title: title.text || row.title.replace(KOSHER_CLAIM, "").trim() || "ארוחה",
    description: desc.includes("לבדוק כשרות") ? desc : `${desc ? `${desc} ` : ""}${KOSHER_CHECK_NOTE}`,
  };
  if (location) (next as { location?: string | null }).location = location.text || null;
  if (tags) next.tags = tags.filter((t) => !t.changed || t.text).map((t) => t.text).filter(Boolean);
  return { row: next, changed: true };
}

/* ------------------------------------------------------------ shabbat */

// Things a Shabbat observer doesn't do: travel, pay, shop, buy food out, shows, rentals.
const FORBIDDEN = wordRe(
  [
    "נסיעה", "נסיעת", "נסיעות", "לנסוע", "נוסעים", "נוסע", "ניסע", "נהיגה", "העברה", "העברת",
    "רכב", "רכבים", "רכבת", "רכבות", "רכבל", "רכבלים", "רכבלית", "אוטובוס", "אוטובוסים", "מונית", "מוניות",
    "מטרו", "חשמלית", "טיסה", "טיסת", "טיסות", "תעופה", "שייט", "סירה", "סירת", "סירות", "מעבורת", "גונדולה", "קיאק",
    "מוזיאון", "מוזיאונים", "מוזיאוני", "גלריה", "גלריות", "גלריית", "אקווריום", "גן\\s+ה?חיות", "פארק\\s+שעשועים",
    "לונה\\s+פארק", "כרטיס", "כרטיסים", "כרטיסי", "כרטיסיה", "תשלום", "בתשלום", "לשלם", "משלמים", "דמי\\s+כניסה",
    "סיור(?:\\s+|-)מודרך", "קניות", "קניון", "קניונים", "חנות", "חנויות", "שוק", "שווקים", "שוקי",
    "מסעדה", "מסעדת", "מסעדות", "בית\\s+קפה", "בתי\\s+קפה", "טרטוריה", "פיצריה", "גלידה", "גלידריה",
    "הופעה", "הופעת", "מופע", "מופעי", "קונצרט", "הצגה", "הצגת", "אופרה", "סדנה", "סדנת", "סדנאות",
    "השכרה", "השכרת", "אופניים", "קורקינט", "קורקינטים", "וספה", "טרקטורון", "ספא",
  ].join("|"),
);
// A title that is plainly a Shabbat item is kept even with a forbidden word nearby
// ("סעודת שבת בבית חב״ד ליד השוק").
const SHABBAT_ITEM = wordRe(
  ["(?:סעודת|ארוחת|קבלת|מנוחת|ליל|כניסת|צאת)\\s+ה?שבת", "תפילה", "תפילת", "בית\\s+ה?כנסת", "בתי\\s+כנסת", "חב[\"״]ד", "קידוש", "הבדלה", "מנוחה", "סעודה", "סעודת"].join("|"),
);
// Not "hotel": the model may file "מנוחה במלון" or a Shabbat meal there; the words decide.
// "ללא כניסה בתשלום", "בלי כניסה בתשלום ובלי קניות", "הכול בחינם וללא נסיעה": a forbidden word
// right after a negation (or after one of NEGATION_LINKS) is what the item avoids, so it doesn't
// count. Only that word: in "ללא מונית ברכבת", "ללא גלוטן במסעדה" or "בלי מדריך לשוק" the train,
// restaurant and market still count. Not "לא": "לא לפספס את המוזיאון" is a museum.
// A list joined by "או" is negated as a whole ("אין צורך בכרטיס או בנסיעה"), but only while each
// word in it is forbidden: "ללא כרטיס או מדריך למוזיאון" still counts the museum. Not "ו": in
// "בלי כרטיס ונסיעה במונית חזרה" the taxi is part of the plan.
const NEGATION_LINKS = "כניסה|צורך|דמי|עלות";
// a second negation in the list ("בלי נסיעה או בלי קניות") is matched on its own
const NEGATORS = "ו?(?:בלי|ללא|בלא|אין|without)";
const NEGATED_WORD = "[^\\s,.;:!?()\u2013\u2014]+";
const NEGATED = new RegExp(
  `(?<!\\p{L})${NEGATORS}\\s+(?:(?:${NEGATION_LINKS})\\s+)?${NEGATED_WORD}(?:\\s+(?:או|or)\\s+(?!${NEGATORS}(?!\\p{L}))${NEGATED_WORD})*`,
  "giu",
);
const OR_SPLIT = /(\s+(?:או|or)\s+)/u;

/** `text` with each negated forbidden word (or "או" list of them) blanked out, so it doesn't count. */
export function withoutNegated(text: string): string {
  return text.replace(NEGATED, (m: string) => {
    // parts: [lead + first word, " או ", word, " או ", word, …]
    const parts = m.split(OR_SPLIT);
    let blanked = 0;
    for (let i = 0; i < parts.length; i += 2) {
      if (!FORBIDDEN.test(parts[i].split(/\s+/).pop() ?? "")) break;
      blanked = i + 1;
    }
    if (blanked === 0) return m;
    const cut = parts.slice(0, blanked).join("").length;
    return " ".repeat(cut) + m.slice(cut);
  });
}

const TRAVEL_CATEGORIES = new Set(["transport", "flight"]);

/** Whether an item inside the Shabbat window is something a Shabbat observer can't do. */
export function forbiddenOnShabbat(row: { title: string; description: string | null; location?: string | null; category: string }): boolean {
  if (TRAVEL_CATEGORIES.has(row.category)) return true;
  // A plainly Shabbat title wins ("תפילה בבית הכנסת ליד המוזיאון", "ארוחת שבת במסעדת המלון" —
  // the prompt asks for Shabbat meals arranged and paid in advance).
  if (SHABBAT_ITEM.test(row.title)) return false;
  return FORBIDDEN.test(withoutNegated(`${row.title} ${row.description ?? ""} ${row.location ?? ""}`));
}

export type ItineraryGuardRow = {
  day_date: string;
  start_time: string | null;
  title: string;
  description: string | null;
  location: string | null;
  category: string;
};

/**
 * The code-side check behind the prompt, for a trip that keeps Shabbat: drops every item whose
 * row falls inside Shabbat / yom tov (shabbatConflict) and is forbidden there, and neutralizes
 * unsourced kosher claims in the rest. Items keep their other fields (the model's raw item).
 */
export function guardShabbatRows<T extends { row: ItineraryGuardRow }>(
  items: T[],
  plan: ShabbatPlan,
): { items: T[]; shabbatDropped: number; kosherFixed: number } {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  let shabbatDropped = 0;
  let kosherFixed = 0;
  const out: T[] = [];
  for (const item of items) {
    const r = item.row;
    if (shabbatConflict(byDate.get(r.day_date), r.start_time) && forbiddenOnShabbat(r)) {
      shabbatDropped++;
      continue;
    }
    const k = neutralizeKosherRow(r);
    if (k.changed) kosherFixed++;
    out.push(k.changed ? { ...item, row: k.row } : item);
  }
  return { items: out, shabbatDropped, kosherFixed };
}
