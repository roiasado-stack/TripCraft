import { isInstant, localDateString, parseLocalDate, tripLength } from "./trip-dates";

export const TRIP_TYPES = [
  { value: "family", label: "משפחה", emoji: "👨‍👩‍👧‍👦" },
  { value: "couple", label: "זוג", emoji: "❤️" },
  { value: "friends", label: "חברים", emoji: "🎉" },
  { value: "organized", label: "מאורגן", emoji: "🚌" },
] as const;
export type TripType = (typeof TRIP_TYPES)[number]["value"];

export const PREFERENCES = [
  { value: "beach", label: "חוף", emoji: "🏖️" },
  { value: "food", label: "אוכל", emoji: "🍽️" },
  { value: "shopping", label: "קניות", emoji: "🛍️" },
  { value: "history", label: "אתרים היסטוריים", emoji: "🏛️" },
  { value: "nightlife", label: "לילה", emoji: "🌙" },
  { value: "sport", label: "ספורט", emoji: "⚽" },
  { value: "accessibility", label: "נגישות", emoji: "♿" },
  { value: "kosher", label: "כשר", emoji: "✡️" },
  { value: "vegetarian", label: "צמחוני", emoji: "🥗" },
] as const;

export const AGE_RANGES = [
  "0-3",
  "4-8",
  "9-12",
  "13-17",
  "18-29",
  "30-49",
  "50-64",
  "65+",
] as const;

export const BUDGET_LEVELS = [
  { value: "low", label: "חסכוני", emoji: "💰" },
  { value: "mid", label: "מאוזן", emoji: "💳" },
  { value: "high", label: "מפנק", emoji: "💎" },
] as const;

export const DOC_CATEGORIES = [
  { value: "flight", label: "כרטיס טיסה", emoji: "✈️" },
  { value: "hotel", label: "אישור מלון", emoji: "🏨" },
  { value: "insurance", label: "ביטוח", emoji: "🛡️" },
  { value: "passport", label: "דרכון / ויזה", emoji: "🛂" },
  { value: "car", label: "רכב / העברה", emoji: "🚗" },
  { value: "other", label: "אחר", emoji: "📄" },
] as const;

export const SUGGESTION_KINDS = [
  { value: "attraction", label: "אטרקציות", emoji: "🎡" },
  { value: "restaurant", label: "מסעדות", emoji: "🍜" },
  { value: "tip", label: "טיפים מקומיים", emoji: "💡" },
  { value: "gear", label: "ציוד", emoji: "🎒" },
] as const;

export const ITINERARY_CATEGORIES = [
  { value: "activity", label: "פעילות", emoji: "🎯" },
  { value: "food", label: "אוכל", emoji: "🍽️" },
  { value: "transport", label: "תחבורה", emoji: "🚕" },
  { value: "flight", label: "טיסה", emoji: "✈️" },
  { value: "hotel", label: "לינה", emoji: "🏨" },
  { value: "free", label: "זמן חופשי", emoji: "🌊" },
] as const;

/**
 * Hebrew destination text → flag emoji, checked as a substring against the
 * whole free-text `destination` field. The place the user wrote first wins
 * ("מילאנו … וחזרה דרך מינכן" is Italy), so list order doesn't matter.
 */
export const DESTINATION_FLAGS: [string, string][] = [
  ["צ'כיה", "🇨🇿"], ["צ׳כיה", "🇨🇿"], ["פראג", "🇨🇿"],
  ["קרואטיה", "🇭🇷"], ["דוברובניק", "🇭🇷"], ["ספליט", "🇭🇷"],
  ["מונטנגרו", "🇲🇪"],
  ["בולגריה", "🇧🇬"],
  ["רומניה", "🇷🇴"],
  ["הונגריה", "🇭🇺"], ["בודפשט", "🇭🇺"],
  ["אוסטריה", "🇦🇹"], ["וינה", "🇦🇹"],
  ["גרמניה", "🇩🇪"], ["ברלין", "🇩🇪"], ["מינכן", "🇩🇪"],
  ["הולנד", "🇳🇱"], ["אמסטרדם", "🇳🇱"],
  ["שוויץ", "🇨🇭"],
  ["בלגיה", "🇧🇪"],
  ["פורטוגל", "🇵🇹"], ["ליסבון", "🇵🇹"],
  ["ספרד", "🇪🇸"], ["ברצלונה", "🇪🇸"], ["מדריד", "🇪🇸"], ["מיורקה", "🇪🇸"],
  ["צרפת", "🇫🇷"], ["פריז", "🇫🇷"], ["ניס", "🇫🇷"],
  ["אנגליה", "🇬🇧"], ["בריטניה", "🇬🇧"], ["לונדון", "🇬🇧"],
  ["אירלנד", "🇮🇪"], ["דבלין", "🇮🇪"],
  ["איטליה", "🇮🇹"], ["רומא", "🇮🇹"], ["מילאנו", "🇮🇹"], ["ונציה", "🇮🇹"], ["פירנצה", "🇮🇹"], ["סיציליה", "🇮🇹"],
  ["יוון", "🇬🇷"], ["אתונה", "🇬🇷"], ["רודוס", "🇬🇷"], ["כרתים", "🇬🇷"], ["סנטוריני", "🇬🇷"], ["קורפו", "🇬🇷"], ["מיקונוס", "🇬🇷"],
  ["קפריסין", "🇨🇾"], ["לרנקה", "🇨🇾"], ["לימסול", "🇨🇾"], ["איה נאפה", "🇨🇾"],
  ["טורקיה", "🇹🇷"], ["איסטנבול", "🇹🇷"], ["אנטליה", "🇹🇷"],
  ["גאורגיה", "🇬🇪"], ["באטומי", "🇬🇪"], ["טביליסי", "🇬🇪"],
  ["ארמניה", "🇦🇲"], ["ירוואן", "🇦🇲"],
  ["אזרבייג'ן", "🇦🇿"],
  ["פולין", "🇵🇱"], ["קרקוב", "🇵🇱"], ["ורשה", "🇵🇱"],
  ["שוודיה", "🇸🇪"], ["נורווגיה", "🇳🇴"], ["דנמרק", "🇩🇰"], ["פינלנד", "🇫🇮"], ["איסלנד", "🇮🇸"],
  ["מרוקו", "🇲🇦"], ["מרקש", "🇲🇦"],
  ["מצרים", "🇪🇬"], ["שארם", "🇪🇬"], ["סיני", "🇪🇬"],
  ["ירדן", "🇯🇴"], ["עקבה", "🇯🇴"], ["פטרה", "🇯🇴"],
  ["דובאי", "🇦🇪"], ["איחוד האמירויות", "🇦🇪"],
  ["תאילנד", "🇹🇭"], ["בנגקוק", "🇹🇭"], ["פוקט", "🇹🇭"], ["קופנגן", "🇹🇭"],
  ["וייטנאם", "🇻🇳"],
  ["הודו", "🇮🇳"], ["גואה", "🇮🇳"],
  ["סרי לנקה", "🇱🇰"],
  ["אינדונזיה", "🇮🇩"], ["באלי", "🇮🇩"],
  ["יפן", "🇯🇵"], ["טוקיו", "🇯🇵"],
  ["דרום קוריאה", "🇰🇷"],
  ["סין", "🇨🇳"],
  ["ארצות הברית", "🇺🇸"], ["ניו יורק", "🇺🇸"], ["מיאמי", "🇺🇸"], ["לוס אנג'לס", "🇺🇸"], ["פלורידה", "🇺🇸"],
  ["קנדה", "🇨🇦"],
  ["מקסיקו", "🇲🇽"], ["קנקון", "🇲🇽"],
  ["ברזיל", "🇧🇷"],
  ["ארגנטינה", "🇦🇷"],
  ["קובה", "🇨🇺"],
  ["זנזיבר", "🇹🇿"], ["טנזניה", "🇹🇿"],
  ["קניה", "🇰🇪"],
  ["דרום אפריקה", "🇿🇦"],
  ["אוסטרליה", "🇦🇺"],
  ["ניו זילנד", "🇳🇿"],
  ["סיישל", "🇸🇨"], ["סיישלס", "🇸🇨"], ["מאהה", "🇸🇨"], ["פראסלין", "🇸🇨"],
  ["מלדיביים", "🇲🇻"],
  ["מאוריציוס", "🇲🇺"],
  ["מלטה", "🇲🇹"],
  ["סלובניה", "🇸🇮"], ["ליובליאנה", "🇸🇮"],
  ["סלובקיה", "🇸🇰"], ["ברטיסלבה", "🇸🇰"],
  ["סרביה", "🇷🇸"], ["בלגרד", "🇷🇸"],
  ["אלבניה", "🇦🇱"],
  ["מקדוניה", "🇲🇰"],
  ["בוסניה", "🇧🇦"],
  ["ליטא", "🇱🇹"], ["וילנה", "🇱🇹"],
  ["לטביה", "🇱🇻"], ["ריגה", "🇱🇻"],
  ["אסטוניה", "🇪🇪"], ["טאלין", "🇪🇪"],
  ["לוקסמבורג", "🇱🇺"],
  ["מונקו", "🇲🇨"],
  ["מולדובה", "🇲🇩"],
  ["אוקראינה", "🇺🇦"],
  ["רוסיה", "🇷🇺"], ["מוסקבה", "🇷🇺"],
  ["טוניסיה", "🇹🇳"], ["תוניסיה", "🇹🇳"], ["טוניס", "🇹🇳"],
  ["עומאן", "🇴🇲"],
  ["בחריין", "🇧🇭"],
  ["סינגפור", "🇸🇬"],
  ["מלזיה", "🇲🇾"], ["קואלה לומפור", "🇲🇾"],
  ["פיליפינים", "🇵🇭"],
  ["קמבודיה", "🇰🇭"],
  ["לאוס", "🇱🇦"],
  ["נפאל", "🇳🇵"], ["קטמנדו", "🇳🇵"],
  ["הונג קונג", "🇭🇰"],
  ["טאיוואן", "🇹🇼"], ["טייוואן", "🇹🇼"],
  ["מונגוליה", "🇲🇳"],
  ["אוזבקיסטן", "🇺🇿"],
  ["קזחסטן", "🇰🇿"],
  ["אתיופיה", "🇪🇹"],
  ["אוגנדה", "🇺🇬"],
  ["רואנדה", "🇷🇼"],
  ["נמיביה", "🇳🇦"],
  ["בוטסואנה", "🇧🇼"],
  ["מדגסקר", "🇲🇬"],
  ["פרו", "🇵🇪"], ["קוסקו", "🇵🇪"],
  ["צ'ילה", "🇨🇱"], ["צ׳ילה", "🇨🇱"],
  ["קולומביה", "🇨🇴"],
  ["קוסטה ריקה", "🇨🇷"],
  ["פנמה", "🇵🇦"],
  ["גואטמלה", "🇬🇹"],
  ["בוליביה", "🇧🇴"],
  ["אקוודור", "🇪🇨"],
  ["אורוגוואי", "🇺🇾"],
  ["דומיניקנית", "🇩🇴"], ["פונטה קאנה", "🇩🇴"],
  ["ג'מייקה", "🇯🇲"], ["ג׳מייקה", "🇯🇲"],
  ["בהאמה", "🇧🇸"],
  ["פוארטו ריקו", "🇵🇷"],
  ["ארובה", "🇦🇼"],
  ["קוראסאו", "🇨🇼"],
  ["פיג'י", "🇫🇯"], ["פיג׳י", "🇫🇯"],
  ["פרובאנס", "🇫🇷"], ["פרובנס", "🇫🇷"],
  ["קולומביה הבריטית", "🇨🇦"], ["ונקובר", "🇨🇦"], ["טורונטו", "🇨🇦"],
  ["סקוטלנד", "🇬🇧"], ["אדינבורו", "🇬🇧"],
  ["טנריף", "🇪🇸"], ["איביזה", "🇪🇸"],
  ["נאפולי", "🇮🇹"], ["פרוג'ה", "🇮🇹"], ["פרוג׳ה", "🇮🇹"], ["סרדיניה", "🇮🇹"],
  ["סלוניקי", "🇬🇷"], ["זקינטוס", "🇬🇷"],
  ["פאפוס", "🇨🇾"],
  ["ציריך", "🇨🇭"], ["לוצרן", "🇨🇭"], ["ז'נבה", "🇨🇭"], ["ז׳נבה", "🇨🇭"],
  ["זלצבורג", "🇦🇹"],
  ["בריסל", "🇧🇪"],
  ["בוקרשט", "🇷🇴"],
  ["זאגרב", "🇭🇷"],
  ["אבו דאבי", "🇦🇪"],
  ["קראבי", "🇹🇭"], ["קוסמוי", "🇹🇭"], ["צ'יאנג מאי", "🇹🇭"],
  ["האנוי", "🇻🇳"],
  ["סיאול", "🇰🇷"],
  ["לאס וגאס", "🇺🇸"], ["סן פרנסיסקו", "🇺🇸"], ["הוואי", "🇺🇸"], ["אורלנדו", "🇺🇸"],
];

/** Best-effort flag for a free-text destination — null when nothing matches. */
export function destinationFlag(destination: string | null | undefined): string | null {
  const d = (destination ?? "").trim();
  if (!d) return null;
  let best: { at: number; key: string; flag: string } | null = null;
  for (const [key, flag] of DESTINATION_FLAGS) {
    const at = d.indexOf(key);
    if (at < 0) continue;
    // Earliest mention wins; at the same spot the longer key is the more
    // specific one ("סיני" over "סין").
    if (!best || at < best.at || (at === best.at && key.length > best.key.length)) best = { at, key, flag };
  }
  return best?.flag ?? null;
}

/** "🇮🇹" → "IT". Null for anything that isn't a two-letter regional-indicator flag. */
export function flagCountryCode(emoji: string | null | undefined): string | null {
  const points = [...(emoji ?? "").trim()].map((c) => c.codePointAt(0) ?? 0);
  if (points.length !== 2 || points.some((p) => p < 0x1f1e6 || p > 0x1f1ff)) return null;
  return String.fromCharCode(...points.map((p) => p - 0x1f1e6 + 65));
}

export function prefLabel(value: string) {
  return PREFERENCES.find((p) => p.value === value)?.label ?? value;
}

export function prefEmoji(value: string) {
  return PREFERENCES.find((p) => p.value === value)?.emoji ?? "•";
}

export function docCategoryLabel(value: string) {
  return DOC_CATEGORIES.find((d) => d.value === value)?.label ?? value;
}

export function suggestionKindLabel(value: string) {
  return SUGGESTION_KINDS.find((s) => s.value === value)?.label ?? value;
}

export function itineraryCategory(value: string) {
  return ITINERARY_CATEGORIES.find((c) => c.value === value) ?? ITINERARY_CATEGORIES[0];
}

// Date-only strings (and wall-clock times without an offset) are the traveller's
// calendar day — parse them as local (see trip-dates), or a phone west of Greenwich
// shows the day before. An instant is read whole, in the viewer's zone like
// formatTimeHeb: its date prefix is the UTC day, so LY84 landing in Israel on
// 29.3 at 00:05 showed as 28.3 next to the right time.
export function formatHeb(date?: string | null) {
  if (!date) return "";
  return ((isInstant(date) ? null : parseLocalDate(date)) ?? new Date(date)).toLocaleDateString("he-IL", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDayHeb(date: string) {
  return (parseLocalDate(date) ?? new Date(date)).toLocaleDateString("he-IL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function formatTimeHeb(value?: string | null) {
  if (!value) return "";
  // value can be an ISO datetime or a HH:MM[:SS] time string
  if (/^\d{2}:\d{2}/.test(value)) return value.slice(0, 5);
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

export function formatDateTimeHeb(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("he-IL", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function daysBetween(start: string, end: string) {
  const out: string[] = [];
  const from = parseLocalDate(start);
  const n = tripLength(start, end);
  if (!from || !n) return out;
  // Count days and build each one at noon: where daylight saving starts at
  // midnight (Cairo, Santiago, Beirut) that midnight doesn't exist, and a
  // midnight-based walk loses the last day.
  for (let i = 0; i < n; i++) out.push(localDateString(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 12)));
  return out;
}

/** Whole days from today until `date` (can be negative). */
export function tripDuration(start?: string | null, end?: string | null): number | null {
  if (!start || !end) return null;
  const d = daysBetween(start, end);
  return d.length;
}
