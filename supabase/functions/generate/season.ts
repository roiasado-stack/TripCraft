/**
 * The trip's month(s) in Hebrew and the season rule for the AI prompts (#86):
 * a February trip must not get a summer-only water park. Pure, string-only —
 * no Date parsing (trip dates are the traveller's calendar day). Unit-tested
 * from src/lib/trip-season.test.ts.
 */
const MONTHS_HE = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
/** "פברואר" or "דצמבר–ינואר" from the trip's YYYY-MM-DD dates (string slicing, no Date parsing), or "". */
export function tripMonthsHe(start: string | null, end: string | null): string {
  const month = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Number(d.slice(5, 7)) - 1 : -1);
  const a = month(start);
  const b = month(end);
  if (a < 0 || a > 11) return "";
  return b < 0 || b > 11 || b === a ? MONTHS_HE[a] : `${MONTHS_HE[a]}–${MONTHS_HE[b]}`;
}
export const SEASON_RULE =
  "התחשב בחודש של הטיול: אל תציע מקומות עונתיים שבדרך כלל סגורים בחודשים האלה (כמו פארקי מים, מועדוני חוף או שייט עונתי בחורף). אל תכתוב בוודאות שמקום סגור או פתוח. אם אינך בטוח שמקום פתוח בעונה — העדף חלופה או כתוב בתיאור שכדאי לוודא שהוא פתוח.";

