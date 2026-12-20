import { describe, expect, it } from "vitest";
import {
  FALLBACK_CANDLES,
  KOSHER_CHECK_NOTE,
  MAX_SHABBAT_PROMPT_LINES,
  type ShabbatPlan,
  estimatedShabbatDays,
  forbiddenOnShabbat,
  guardShabbatRows,
  keepsShabbat,
  neutralizeKosherRow,
  shabbatConflict,
  shabbatPromptLines,
  stripKosherClaims,
  withoutNegated,
} from "../../supabase/functions/generate/shabbat";

// Rome, a Friday landing (the #83 eval fixture's shape). Times are test data in Hebcal's format.
const ROME: ShabbatPlan = {
  estimated: false,
  days: [
    { date: "2026-12-18", candles: "16:21", havdalah: null, holiday: null, restricted: false },
    { date: "2026-12-19", candles: null, havdalah: "17:31", holiday: null, restricted: true },
  ],
};

const row = (o: Partial<{ day_date: string; start_time: string | null; title: string; description: string | null; location: string | null; category: string }>) => ({
  row: {
    day_date: "2026-12-19",
    start_time: "10:00",
    title: "פריט",
    description: null,
    location: null,
    category: "activity",
    ...o,
  },
});

describe("keepsShabbat — which trips change at all", () => {
  it("is false for every trip with no kosher participant", () => {
    expect(keepsShabbat([])).toBe(false);
    expect(keepsShabbat(null)).toBe(false);
    expect(keepsShabbat(undefined)).toBe(false);
    expect(keepsShabbat([{ preferences: [] }, { preferences: null }, {}])).toBe(false);
    expect(keepsShabbat([{ preferences: ["vegetarian", "food", "history", "shopping"] }])).toBe(false);
  });
  it("is true when any participant keeps kosher (the same signal as the itinerary screen)", () => {
    expect(keepsShabbat([{ preferences: ["beach"] }, { preferences: ["kosher"] }])).toBe(true);
  });
});

describe("shabbatConflict — shared with the ⚠ בשבת marker", () => {
  const [fri, sat] = ROME.days;
  it("erev: from candle lighting only", () => {
    expect(shabbatConflict(fri, "16:20")).toBe(false);
    expect(shabbatConflict(fri, "16:21")).toBe(true);
    expect(shabbatConflict(fri, "20:00:00")).toBe(true);
    expect(shabbatConflict(fri, null)).toBe(false);
  });
  it("Shabbat: until havdalah; no time counts", () => {
    expect(shabbatConflict(sat, "09:00")).toBe(true);
    expect(shabbatConflict(sat, null)).toBe(true);
    expect(shabbatConflict(sat, "17:31")).toBe(false);
    expect(shabbatConflict(sat, "20:00")).toBe(false);
  });
  it("a restricted day with no havdalah (first day of a two-day yom tov) is restricted all day", () => {
    expect(shabbatConflict({ date: "x", candles: "19:00", havdalah: null, holiday: "פסח א׳", restricted: true }, "23:00")).toBe(true);
  });
  it("no Shabbat row for the day → no conflict", () => {
    expect(shabbatConflict(undefined, "12:00")).toBe(false);
  });
});

describe("estimatedShabbatDays — when real times are missing", () => {
  it("Fridays from the early cut-off, Saturdays all day, nothing else", () => {
    expect(estimatedShabbatDays("2026-12-17", "2026-12-21")).toEqual([
      { date: "2026-12-18", candles: FALLBACK_CANDLES, havdalah: null, holiday: null, restricted: false },
      { date: "2026-12-19", candles: null, havdalah: null, holiday: null, restricted: true },
    ]);
  });
  it("no or bad dates → none", () => {
    expect(estimatedShabbatDays(null, "2026-12-21")).toEqual([]);
    expect(estimatedShabbatDays("2026-12-21", "2026-12-17")).toEqual([]);
    expect(estimatedShabbatDays("2026-13-40", "2026-12-21")).toEqual([]);
  });
});

describe("shabbatPromptLines", () => {
  it("names each planned day's window in local time, and the kosher rule", () => {
    const s = shabbatPromptLines(ROME, ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(s.startsWith("\n- ")).toBe(true);
    expect(s).toContain("2026-12-18 (שישי): הדלקת נרות ב-16:21");
    expect(s).toContain("2026-12-19 (שבת): שבת/חג עד ההבדלה ב-17:31");
    expect(s).toContain("לבדוק כשרות");
    expect(s).not.toContain("2026-12-17 (");
  });
  it("a window with no Shabbat day still gets the kosher rule, and only it", () => {
    const s = shabbatPromptLines(ROME, ["2026-12-21"]);
    expect(s).toContain("כשרות");
    expect(s).not.toContain("שמירת שבת");
  });
  it("lists at most MAX_SHABBAT_PROMPT_LINES days, then the general rule", () => {
    const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
    const plan: ShabbatPlan = { estimated: false, days: days.map((date) => ({ date, candles: "18:45", havdalah: null, holiday: "חג", restricted: true })) };
    const s = shabbatPromptLines(plan, days);
    expect(s.split("\n").filter((l) => /^  \d{4}-/.test(l))).toHaveLength(MAX_SHABBAT_PROMPT_LINES);
    expect(s).toContain("אותו כלל");
    expect(s.length).toBeLessThan(3500);
  });
  it("says when the times are an estimate", () => {
    const s = shabbatPromptLines({ estimated: true, days: estimatedShabbatDays("2026-12-18", "2026-12-19") }, ["2026-12-18", "2026-12-19"]);
    expect(s).toContain("לא ידוע");
    expect(s).toContain("כל היום");
  });
});

describe("forbiddenOnShabbat", () => {
  const f = (title: string, description: string | null = null, category = "activity") =>
    forbiddenOnShabbat({ title, description, location: null, category });
  it("drops travel, paid entry, shopping and eating out", () => {
    expect(f("נסיעה ברכבת לפירנצה")).toBe(true);
    expect(f("ביקור במוזיאוני הוותיקן")).toBe(true);
    expect(f("קניות בויה דל קורסו")).toBe(true);
    expect(f("ארוחת צהריים", "במסעדת בן עמי ברובע היהודי", "food")).toBe(true);
    expect(f("סיור מודרך בקולוסיאום")).toBe(true);
    expect(f("גלידה ליד מזרקת טרווי")).toBe(true);
    expect(f("חזרה למלון", null, "transport")).toBe(true);
    expect(f("שייט על הטיבר")).toBe(true);
  });
  it("keeps what an observer does on Shabbat", () => {
    expect(f("תפילת שחרית בבית הכנסת הגדול")).toBe(false);
    expect(f("סעודת שבת בבית חב״ד", "הוזמנה ושולמה מראש, ליד שוק קמפו דה פיורי", "food")).toBe(false);
    expect(f("הליכה ברגל בגטו היהודי")).toBe(false);
    expect(f("מנוחה במלון", null, "free")).toBe(false);
    expect(f("טיול רגלי בפארק וילה בורגזה")).toBe(false);
  });
  // Real items from the Rome re-run (Sonnet 5.5, 17.12): 9 of 9 dropped walks were permitted.
  it("ignores what an item says it avoids (בלי / ללא / אין)", () => {
    expect(f("הליכה בגבעת הג׳אניקולו", "תצפית על כל העיר, ללא כניסה בתשלום")).toBe(false);
    expect(f("טיול רגלי ברובע", "בלי כניסה בתשלום ובלי קניות")).toBe(false);
    expect(f("הליכה לפיאצה נבונה", "ללא תשלום")).toBe(false);
    expect(f("הליכה לאורך הטיבר", "הכול בחינם וללא נסיעה")).toBe(false);
    expect(f("גן בורגזה ברגל", "אין צורך בכרטיס")).toBe(false);
    expect(withoutNegated("בלי כניסה בתשלום ובלי קניות").trim()).toBe("");
    expect(withoutNegated("ללא גלוטן")).toBe("ללא גלוטן");
  });
  it("a negation covers an או list of forbidden words", () => {
    expect(f("גן בורגזה ברגל", "אין צורך בכרטיס או בנסיעה")).toBe(false);
    expect(f("הליכה ברובע", "ללא תשלום או קניות, רק הליכה")).toBe(false);
    expect(f("הליכה", "בלי כרטיס או נסיעה או קניות")).toBe(false);
    expect(withoutNegated("אין צורך בכרטיס או בנסיעה").trim()).toBe("");
    expect(f("הליכה", "בלי נסיעה או בלי קניות")).toBe(false);
    // the list stops at the first word that isn't forbidden
    expect(f("הליכה", "ללא כרטיס או מדריך למוזיאון")).toBe(true);
    expect(f("הליכה", "ללא גלוטן או מסעדה")).toBe(true);
    expect(f("הליכה", "ללא כרטיס או נסיעה, ואחר כך מונית")).toBe(true);
    expect(f("הליכה", "אין צורך בכרטיס או במדריך, נסיעה ברכבת")).toBe(true);
  });
  it("a negation covers only its own phrase", () => {
    expect(f("הליכה", "ללא כניסה בתשלום, ואחר כך נסיעה במונית")).toBe(true);
    expect(f("הליכה", "בלי כרטיס ונסיעה במונית חזרה")).toBe(true);
    expect(f("הליכה", "לא לפספס את המוזיאון")).toBe(true);
    expect(f("הליכה", "ללא מונית ברכבת")).toBe(true);
    expect(f("ארוחת בוקר", "ללא גלוטן במסעדה", "food")).toBe(true);
    expect(f("כניסה ללא תשלום למוזיאון")).toBe(true);
    expect(f("הליכה בלי מדריך לשוק")).toBe(true);
  });
  it("matches whole words only", () => {
    expect(f("טעימות שוקולד במלון")).toBe(false); // not שוק
    expect(f("מבנה מורכב ויפה")).toBe(false); // not רכב
    expect(f("בשוק")).toBe(true);
  });
  it("a plainly Shabbat title wins over a forbidden word, but never over travel", () => {
    expect(f("תפילה בבית הכנסת הגדול ליד המוזיאון היהודי")).toBe(false);
    expect(f("ארוחת שבת במסעדת המלון", "הוזמנה ושולמה מראש", "food")).toBe(false);
    expect(f("מנוחה במלון", null, "hotel")).toBe(false);
    expect(f("נסיעה לבית הכנסת", null, "transport")).toBe(true);
    // "שבת" alone isn't a Shabbat item: a museum "on Shabbat morning" is still a museum.
    expect(f("ביקור במוזיאון בשבת בבוקר")).toBe(true);
    expect(f("קבלת שבת בבית הכנסת")).toBe(false);
    expect(f("קניות לפני שבת")).toBe(true);
    expect(f("סיור שבת בשוק")).toBe(true);
  });
});

describe("stripKosherClaims / neutralizeKosherRow", () => {
  it("takes out an unsourced claim (the eval's ארוחה כשרה בגטו)", () => {
    expect(stripKosherClaims("ארוחה כשרה בגטו")).toEqual({ text: "ארוחה בגטו", changed: true });
    expect(stripKosherClaims("מסעדה כשרה למהדרין בטרסטוורה").text).toBe("מסעדה בטרסטוורה");
    expect(stripKosherClaims("ארוחת ערב במסעדה הכשרה Ba'Ghetto, תפריט חלבי").text).toBe("ארוחת ערב במסעדה Ba'Ghetto, תפריט חלבי");
    expect(stripKosherClaims("Kosher pizza").text).toBe("pizza");
  });
  // Real descriptions from the Rome re-run that were corrupted before (7 rows counted as kosher_fixed).
  it("leaves text that claims nothing about a place", () => {
    for (const t of [
      "מי שמקפיד על כשרות צריך לבדוק כשרות מראש",
      "אלי ורותי מקפידים על כשרות, לכן הארוחה במלון",
      "כדאי לשאול על תעודת השגחה ותעודת כשרות",
      "למשפחה ששומרת כשרות: להביא אוכל מהבית",
      "רמת הכשרות משתנה ממקום למקום",
      "מקפידים על אוכל כשר",
    ]) {
      expect(stripKosherClaims(t)).toEqual({ text: t, changed: false });
    }
    expect(neutralizeKosherRow({ title: "ארוחת ערב במלון", description: "אלי ורותי מקפידים על כשרות, לכן…" }).changed).toBe(false);
  });
  it("still takes out a claim that a place is kosher", () => {
    expect(stripKosherClaims("שתי מסעדות כשרות ליד הגטו").text).toBe("שתי מסעדות ליד הגטו");
    expect(stripKosherClaims("מקפידים על כשרות? יש כאן מסעדה כשרה").text).toBe("מקפידים על כשרות? יש כאן מסעדה");
    expect(stripKosherClaims("מסעדה ששומרת כשרות ליד הגטו").changed).toBe(true);
    expect(stripKosherClaims("ארוחה במסעדה שומרת כשרות").changed).toBe(true);
    expect(stripKosherClaims("המסעדה שומרת כשרות").changed).toBe(true);
    expect(stripKosherClaims("המסעדה מקפידה על כשרות מלאה").changed).toBe(true);
    expect(stripKosherClaims("מסעדה עם כשרות מהדרין").changed).toBe(true);
    expect(stripKosherClaims("ארוחה בכשרות מהדרין").changed).toBe(true);
    expect(stripKosherClaims("בית חב״ד עם תעודת כשרות").changed).toBe(true);
    expect(stripKosherClaims("מסעדה עם כשרות של הרבנות").changed).toBe(true);
    expect(stripKosherClaims("בית חב״ד עם תעודת כשרות").text).toBe("בית חב״ד");
    expect(stripKosherClaims("המסעדה מקפידה על כשרות מלאה").text).toBe("המסעדה");
    expect(stripKosherClaims("ארוחת ערב במסעדה ששומרת כשרות, ליד הגטו").text).toBe("ארוחת ערב במסעדה, ליד הגטו");
  });
  it("takes out a named supervision and a graded כשרות מלאה", () => {
    expect(stripKosherClaims("מסעדה בהשגחת הרבנות, כשרות מלאה")).toEqual({ text: "מסעדה", changed: true });
    expect(stripKosherClaims("מסעדה בהשגחת הרבנות, כשרות מלאה, תפריט חלבי").text).toBe("מסעדה, תפריט חלבי");
    expect(stripKosherClaims("פיצריה בהשגחת בד״ץ ליד הגטו").text).toBe("פיצריה ליד הגטו");
    expect(stripKosherClaims("מאפיה תחת השגחת הרב לוי").text).toBe("מאפיה");
    expect(stripKosherClaims("מסעדה עם השגחת הרבנות המקומית").text).toBe("מסעדה");
    expect(stripKosherClaims("מסעדה בהשגחת הרב של העיר").text).toBe("מסעדה");
    expect(stripKosherClaims("מסעדה בהשגחת הרב הראשי של רומא, תפריט חלבי").text).toBe("מסעדה, תפריט חלבי");
    expect(stripKosherClaims("מסעדה בהשגחת הרב המקומי").text).toBe("מסעדה");
    expect(stripKosherClaims("מסעדה: כשרות מלאה, מומלץ להזמין").text).toBe("מסעדה: מומלץ להזמין");
    expect(stripKosherClaims("בית חב״ד - כשרות מלאה").changed).toBe(true);
    expect(stripKosherClaims("מסעדה כשרות מלאה").changed).toBe(true);
    expect(stripKosherClaims("בית חב״ד - כשרות מלאה - ליד הגטו").text).toBe("בית חב״ד - ליד הגטו");
    expect(stripKosherClaims("שוק - כשרות מלאה - ליד הגטו").text).toBe("שוק - ליד הגטו");
    expect(stripKosherClaims("מסעדה - כשרות מלאה, ליד הגטו").text).toBe("מסעדה, ליד הגטו");
    expect(stripKosherClaims("שוק בהשגחת הרבנות - כשרות מלאה, קרוב למלון").text).toBe("שוק, קרוב למלון");
    expect(stripKosherClaims("מסעדה בהשגחת הרבנות, כשרות מלאה (חלבי)").text).toBe("מסעדה (חלבי)");
    expect(stripKosherClaims("מסעדה בהשגחת הרבנות.\nכשרות מלאה").changed).toBe(true);
    expect(stripKosherClaims("מסעדה בהשגחת הרבנות.\nכשרות מלאה").text).not.toContain("כשרות");
    const row = neutralizeKosherRow({ title: "ארוחת ערב", description: "מסעדה בהשגחת הרבנות, כשרות מלאה" });
    expect(row.row.description).toBe(`מסעדה ${KOSHER_CHECK_NOTE}`);
  });
  it("leaves supervision the traveller is told to check, and כשרות מלאה they need", () => {
    for (const t of [
      "כדאי לוודא שהמסעדה בהשגחת הרבנות",
      "לשאול אם המקום בהשגחת בד״ץ",
      "אנחנו דורשים כשרות מלאה",
      "מי שמקפיד על כשרות מלאה יביא אוכל",
      "בריכה בהשגחת מציל",
      "מקפידים - כשרות מלאה",
      "המשפחה מקפידה על כשרות - כשרות מלאה",
      "דרישות: כשרות מלאה",
      "הנוסעים שומרי שבת, כשרות מלאה",
      "כשרות מלאה נדרשת מהמשתתפים",
      "הצעה למסעדה, כשרות מלאה נדרשת",
      "אלי ורותי מקפידים על כשרות - לכן נבחר מסעדות",
    ]) {
      expect(stripKosherClaims(t)).toEqual({ text: t, changed: false });
    }
  });
  it("leaves the wanted wording and unrelated words alone", () => {
    expect(stripKosherClaims("כדאי לבדוק כשרות במקום")).toEqual({ text: "כדאי לבדוק כשרות במקום", changed: false });
    expect(stripKosherClaims("בדקו את הכשרות לפני")).toEqual({ text: "בדקו את הכשרות לפני", changed: false });
    expect(stripKosherClaims("מכשיר חשמלי וכשרון").changed).toBe(false);
  });
  it("adds the check note once and drops kosher tags", () => {
    const { row, changed } = neutralizeKosherRow({ title: "ארוחה כשרה בגטו", description: "פסטה וארטישוק", tags: ["כשר", "אוכל"] });
    expect(changed).toBe(true);
    expect(row).toEqual({ title: "ארוחה בגטו", description: `פסטה וארטישוק ${KOSHER_CHECK_NOTE}`, tags: ["אוכל"] });
    const again = neutralizeKosherRow({ title: "פיצה", description: "כשר, כדאי לבדוק כשרות", location: null });
    expect(again.row.description).toBe("כדאי לבדוק כשרות");
  });
  it("returns the same row object when there is no claim", () => {
    const r = { title: "קולוסיאום", description: "אמפיתאטרון רומי", location: "רומא" };
    expect(neutralizeKosherRow(r).row).toBe(r);
  });
});

describe("guardShabbatRows — the code-side check", () => {
  it("drops forbidden rows inside Shabbat, keeps the rest, and fixes kosher claims", () => {
    const items = [
      row({ day_date: "2026-12-18", start_time: "11:00", title: "מוזיאוני הוותיקן" }), // erev, before candles: kept
      row({ day_date: "2026-12-18", start_time: "17:00", title: "ארוחת ערב", description: "במסעדה כשרה ברובע", category: "food" }), // Shabbat: dropped
      row({ day_date: "2026-12-19", start_time: "09:00", title: "תפילת שחרית בבית הכנסת הגדול" }), // kept
      row({ day_date: "2026-12-19", start_time: "14:00", title: "נסיעה במונית לטרסטוורה", category: "transport" }), // dropped
      row({ day_date: "2026-12-19", start_time: "19:00", title: "ארוחה כשרה בגטו", category: "food" }), // after havdalah: kept, claim fixed
    ];
    const g = guardShabbatRows(items, ROME);
    expect(g.shabbatDropped).toBe(2);
    expect(g.kosherFixed).toBe(1);
    expect(g.items.map((i) => i.row.title)).toEqual(["מוזיאוני הוותיקן", "תפילת שחרית בבית הכנסת הגדול", "ארוחה בגטו"]);
    expect(g.items[2].row.description).toBe(KOSHER_CHECK_NOTE);
    // Untouched items are the same objects (their raw model item rides along).
    expect(g.items[0]).toBe(items[0]);
  });
  it("Rome re-run: a permitted Shabbat walk and a cautious note survive untouched", () => {
    const items = [
      row({ day_date: "2026-12-19", start_time: "15:00", title: "הליכה בגבעת הג׳אניקולו", description: "תצפית על העיר, ללא כניסה בתשלום וללא נסיעה" }),
      row({ day_date: "2026-12-19", start_time: "12:30", title: "סעודת שבת במלון", description: "אלי ורותי מקפידים על כשרות, לכן הוזמנה מראש", category: "food" }),
    ];
    const g = guardShabbatRows(items, ROME);
    expect(g).toEqual({ items, shabbatDropped: 0, kosherFixed: 0 });
    expect(g.items[0]).toBe(items[0]);
    expect(g.items[1]).toBe(items[1]);
  });
  it("with the estimate, Friday from the cut-off and all of Saturday count", () => {
    const plan: ShabbatPlan = { estimated: true, days: estimatedShabbatDays("2026-12-18", "2026-12-19") };
    const g = guardShabbatRows(
      [
        row({ day_date: "2026-12-18", start_time: "14:00", title: "קניות" }),
        row({ day_date: "2026-12-18", start_time: "15:30", title: "קניות" }),
        row({ day_date: "2026-12-19", start_time: "21:00", title: "מוזיאון" }),
      ],
      plan,
    );
    expect(g.items.map((i) => i.row.start_time)).toEqual(["14:00"]);
  });
});
