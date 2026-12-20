/**
 * Content for the find_kosher knowledge base — Cyprus, Rome, Batumi (the
 * first 3 destinations, chosen 2026-09-04, pending the real travel agent's
 * answer — see FINAL-PROJECT-BRIEF.md §5 שלב ד). Every fact here was
 * gathered by an agent with live WebFetch/WebSearch against chabad.org, the
 * Chief Rabbinate of Cyprus, totallyjewishtravel.com and chabadbatumi.ge on
 * 2026-09-03 — nothing here is recalled from training data or guessed.
 * Athens and Dubai were added for #143 (2026-12-17), from chabad.gr,
 * chabadgulf.com and totallyjewishtravel.com.
 * Shabbat times are deliberately NOT hardcoded (they'd be wrong for any date
 * but the one looked up) — those chunks point to chabad.org's live per-city
 * page instead, matching the same "live search over stale data" philosophy
 * already used in src/lib/maps.ts's kosherSearchUrl/chabadSearchUrl.
 *
 * Consumed by seed-knowledge.ts, which embeds each `content` string with
 * Voyage AI and inserts the row into knowledge_chunks.
 */

export type KnowledgeChunk = {
  destination: "cyprus" | "rome" | "batumi" | "athens" | "dubai";
  category: "chabad" | "kosher" | "shabbat" | "poi";
  title: string;
  content: string;
  source_url: string;
  source_verified_on: string; // YYYY-MM-DD
};

const VERIFIED = "2026-09-03";
// Athens and Dubai (#143): opened and read by an agent on 2026-12-17. Dubai
// places come from Chabad of the Gulf's kosher list, which names no
// certifying body or hours, so those items say only "listed by Chabad".
const VERIFIED_1217 = "2026-12-17";
const CHABAD_GULF_KOSHER = "https://chabadgulf.com/uae/kosher-food/";

export const KNOWLEDGE_CHUNKS: KnowledgeChunk[] = [
  // --- Cyprus --------------------------------------------------------------
  {
    destination: "cyprus",
    category: "chabad",
    title: "בתי חב״ד בקפריסין",
    content:
      "בקפריסין יש בית חב״ד מרכזי בלרנקה: Chabad - CJCC (Cyprus Jewish Community Centres), כתובת Apollodorou 4, Larnaca 6020, טלפון +357-24-668-753, אתר ChabadCyprus.com, בראשות הרב אריה זאב רסקין. בלימסול פועל Chabad House of Limassol, כתובת Porfyriou Dikaiou 5, Limassol 3095, טלפון +357-25-363-770, אתר chabadlimassol.com, בראשות הרב יאיר בייץ. בפאפוס פועל בית חב״ד משלה (פירוט בפריט נפרד), וקיימים גם סניפים באיה נאפה ובקפריסין הצפונית.",
    source_url: "https://www.chabad.org/jewish-centers/118616/Larnaca/Synagogue/Chabad-CJCC-Cyprus-Jewish-Community-Centres",
    source_verified_on: VERIFIED,
  },
  {
    destination: "cyprus",
    category: "chabad",
    title: "בית חב״ד פאפוס",
    content:
      "בפאפוס פועל בית חב״ד: Chabad of Paphos, כתובת 5 Othellou Street, Kato Paphos 8042 (באזור התיירותי קאטו פאפוס), טלפון +357-99-981770, אתר chabad-paphos.com, בראשות הרב איציק אייזנבך ורעייתו חנה. במקום בית כנסת עם תפילות יומיות ובשבת, ארוחות שבת וחג פתוחות לכולם, ומסעדה כשרה למהדרין.",
    source_url: "https://chabad-paphos.com/en/about/",
    source_verified_on: "2026-09-29",
  },
  {
    destination: "cyprus",
    category: "kosher",
    title: "מסעדות ועסקי מזון כשרים בקפריסין",
    content:
      "בלרנקה פועלת מחלקת כשרות של הרבנות הראשית לקפריסין. מסעדות ועסקים עם תעודת כשרות מהדרין, כולם בכתובת בית חב״ד (Apollodorou 4, Larnaca): Sambation (בשרי, טל׳ +357-24242425), Shamaim (חלבי/פיצה, טל׳ +357-95590988), Holy Sushi (טל׳ +357-95054586), Glatt-Shop (מכולת כשרה, טל׳ +357-24242420). בכיכר זוחורי בלרנקה פועלת גם Burger Philosophy, מופיעה ברשימת הרבנות ללא ציון רמת השגחה. בלימסול מופיעות ברשימת הרבנות המסעדות Alenbi ו-Moses (מהדרין), וכן King David, BRACHA Catering, Delicateso, Asado ו-Honi Poke — ללא ציון רמת השגחה וללא כתובות מפורסמות. מומלץ לוודא תעודת כשרות בפועל במקום לפני הזמנה, במיוחד בלימסול.",
    source_url: "https://rabbinatecyprus.org/en/info/6372/",
    source_verified_on: VERIFIED,
  },
  {
    destination: "cyprus",
    category: "shabbat",
    title: "זמני שבת בקפריסין",
    content:
      "זמני כניסת ויציאת שבת משתנים כל שבוע — אין להסתמך על מספר קבוע. לזמנים מדויקים ומעודכנים בלרנקה: https://www.chabad.org/calendar/candlelighting_cdo/locationId/671/locationType/1/jewish/Candle-Lighting.htm — ובלימסול: https://www.chabad.org/calendar/candlelighting_cdo/locationId/779/locationType/1/jewish/Candle-Lighting.htm",
    source_url: "https://www.chabad.org/calendar/candlelighting_cdo/locationId/671/locationType/1/jewish/Candle-Lighting.htm",
    source_verified_on: VERIFIED,
  },
  {
    destination: "cyprus",
    category: "poi",
    title: "נקודות עניין בקפריסין",
    content:
      "בלרנקה: חוף פיניקודס (Finikoudes) — טיילת חוף עם דקלים ומים רדודים, מתאים למשפחות; אגם המלח וחלה סולטן טקה — אגם עם פלמינגו בחורף ומסגד עתיק לצידו; אמת המים העות׳מאנית (Kamares Aqueduct) מהמאה ה-18. בלימסול: טירת לימסול והעיר העתיקה — טירה מימי הביניים עם מוזיאון קפריסין הימי-ביניימי בתוכה; קוריון (Kourion) — אתר ארכיאולוגי יווני-רומי עם אמפיתיאטרון משוחזר ופסיפסים.",
    source_url: "https://www.chabad.org/jewish-centers/118616/Larnaca",
    source_verified_on: VERIFIED,
  },

  // --- Rome ------------------------------------------------------------------
  {
    destination: "rome",
    category: "chabad",
    title: "בתי חב״ד ברומא",
    content:
      "ברומא פועל Chabad-Lubavitch of Rome בראשות הרב יצחק חזן, טלפון +39-33-3813-0919, אתר www.chabadroma.org (כתובת מדויקת אינה מפורסמת — מומלץ ליצור קשר טלפוני או במייל מראש). בגטו היהודי של רומא פועל גם Beis Chabad Jewish Ghetto Rome, כתובת Via di S. Maria del Pianto 1A, Rome 00186, טלפון +39-06-3649-2393, אתר www.chabadjewishghettorome.it, בראשות הרב אהרון (רוני) קנרוטו.",
    source_url: "https://www.chabad.org/jewish-centers/118623/Rome/Synagogue/Chabad-Lubavitch-of-Rome",
    source_verified_on: VERIFIED,
  },
  {
    destination: "rome",
    category: "kosher",
    title: "מסעדות כשרות ברומא",
    content:
      "מסעדות בהשגחת בית הדין הרבני של רומא (Beth Din Rome), רובן באזור הגטו היהודי סביב Via Portico d'Ottavia: Ba'Ghetto (בשרי, טל׳ +39 06 6889 2868), Ba'Ghetto Milky (חלבי, טל׳ +39 06 6830 0077), Bellacarne (בשרי, טל׳ +39 06 683 3104), Bona Pizza Romana (חלבי/פיצה, גלאט, טל׳ +39 06 6880 5820), Casalino Osteria Kosher (חלבי, טל׳ +39 06 7978 1514), Little Tripoli (בשרי, טל׳ +39 06 6422 0481). Lisa Kosher פועלת בהשגחת חב״ד (טל׳ +39 338 1690147). כתובות מדויקות משתנות — מומלץ לוודא בעת ההזמנה.",
    source_url: "https://totallyjewishtravel.com/kosherrestaurants-TJ920-Rome_Italy-Kosher_Eateries.html",
    source_verified_on: VERIFIED,
  },
  {
    destination: "rome",
    category: "shabbat",
    title: "זמני שבת ברומא",
    content:
      "זמני כניסת ויציאת שבת משתנים כל שבוע — אין להסתמך על מספר קבוע. לזמנים מדויקים ומעודכנים ברומא: https://www.chabad.org/calendar/candlelighting_cdo/locationId/449/locationType/1/jewish/Candle-Lighting.htm",
    source_url: "https://www.chabad.org/calendar/candlelighting_cdo/locationId/449/locationType/1/jewish/Candle-Lighting.htm",
    source_verified_on: VERIFIED,
  },
  {
    destination: "rome",
    category: "poi",
    title: "נקודות עניין ברומא",
    content:
      "הקולוסאום — האמפיתיאטרון הרומי המפורסם מהמאה הראשונה; הפורום הרומי וגבעת הפלטין — המרכז הציבורי של רומא העתיקה, סמוך לקולוסאום; הפנתאון — מקדש רומי ששרד במלואו, כניסה חינם; מזרקת טרווי — מזרקה בארוקית ואתר צילום מרכזי; מוזיאוני הוותיקן וכנסיית פטרוס הקדוש — כולל קפלת הסיסטינה והכנסייה הגדולה בעולם.",
    source_url: "https://www.chabad.org/jewish-centers/118623/Rome",
    source_verified_on: VERIFIED,
  },

  // --- Batumi ------------------------------------------------------------------
  {
    destination: "batumi",
    category: "chabad",
    title: "בית חב״ד בבאטומי",
    content:
      "בבאטומי פועל בית חב״ד יחיד: Chabad of Batumi, כתובת 10 V. Gorgasali Street, Batumi 0160, טלפון +995-551-122-369, אתר www.chabadbatumi.ge, בראשות הרב זאב מנדלזון.",
    source_url: "https://www.chabad.org/jewish-centers/3962588/Batumi/Synagogue/Chabad-of-Batumi",
    source_verified_on: VERIFIED,
  },
  {
    destination: "batumi",
    category: "kosher",
    title: "מסעדות כשרות בבאטומי",
    content:
      "בבאטומי אין רבנות מקומית מוסמכת המפקחת על כשרות — ההשגחה היא באחריות חב״ד באטומי או רב מקומי (Vaad), רמה פחות רשמית מקפריסין או רומא. מסעדות: Mendi's Kosher Restaurant, בתוך בית חב״ד, 10 Gorgasali Street (בשרי, השגחת חב״ד, טל׳ +995-551-122-369); Kinor David Kosher Restaurant ו-Kohelet Kosher Restaurant, בתוך מלון King Solomon, 19 Pirosmani Street (בשרי/חלבי בהתאמה, השגחת רב מקומי, טל׳ +995 422 21 10 77); Organique Batumi (בשרי, השגחת רב מקומי, טל׳ +972 52-889-9454).",
    source_url: "https://www.totallyjewishtravel.com/kosherrestaurants-TJ7799-Batumi_Georgia-Kosher_Eateries.html",
    source_verified_on: VERIFIED,
  },
  {
    destination: "batumi",
    category: "shabbat",
    title: "זמני שבת בבאטומי",
    content:
      "זמני כניסת ויציאת שבת משתנים כל שבוע — אין להסתמך על מספר קבוע. לזמנים מדויקים ומעודכנים בבאטומי: https://www.chabad.org/calendar/candlelighting_cdo/locationId/1649/locationType/1/jewish/Candle-Lighting.htm",
    source_url: "https://www.chabad.org/calendar/candlelighting_cdo/locationId/1649/locationType/1/jewish/Candle-Lighting.htm",
    source_verified_on: VERIFIED,
  },
  {
    destination: "batumi",
    category: "poi",
    title: "נקודות עניין בבאטומי",
    content:
      "פסל עלי ונינו (Ali and Nino) — שני פסלי מתכת נעים שמתמזגים זה בזה, מרשים לראות בשקיעה על הטיילת; טיילת באטומי (Batumi Boulevard) — הטיילת הראשית לאורך החוף; הגן הבוטני של באטומי — גן גדול על הגבעה מול הים השחור, מתאים לעגלות; הרכבל ארגו (Argo Cable Car) — עולה להר אנוריה עם נוף פנורמי; מגדל האלפבית — מגדל בצורת DNA עם 33 אותיות האלפבית הגאורגי ומרפסת תצפית.",
    source_url: "https://www.chabad.org/jewish-centers/3962588/Batumi",
    source_verified_on: VERIFIED,
  },
  // --- Athens ---------------------------------------------------------------
  {
    destination: "athens",
    category: "chabad",
    title: "בית חב״ד באתונה",
    content:
      "בית חב״ד אתונה (בראשות הרב מנדל הנדל) נמצא ברחוב Aisopou 10, אתונה 10554, בשכונת פסירי, טלפון +30-210-323-3825, גם בוואטסאפ 306906587326+. בבית חב״ד מתקיימות תפילות, אבל לא תמיד יש מניין — כדאי לבדוק מראש את זמני התפילה בדף של בית חב״ד. יש מקווה לנשים בלבד, ואין ערוב באתונה.",
    source_url: "https://www.chabad.gr/templates/articlecco_cdo/aid/668546/jewish/Frequently-Asked-Questions.htm",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "kosher",
    title: "גוסטיז׳ו — מסעדה בשרית בפסירי",
    content:
      "גוסטיז׳ו (Gostijo) היא מסעדה בשרית במטבח יהודי-יווני, בתוך בניין בית חב״ד, Aisopou 10, פסירי, ליד כיכר מונסטירקי. בהשגחת הרב מנדל הנדל מבית חב״ד אתונה: מהדרין, גלאט, חלק בית יוסף, בישול ישראל (כרמ״א). שעות לפי הדף: ראשון עד חמישי 13:30-21:30 (הזמנה אחרונה ב-21:00). הדף לא מפרסם שעות לשישי ולשבת — מומלץ לא לתכנן שם סעודת שבת ולברר מראש מול בית חב״ד. אתר: gostijo.gr.",
    source_url: "https://www.chabad.gr/restaurant",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "kosher",
    title: "פרקלו — בית קפה חלבי בפסירי",
    content:
      "פרקלו (Parakalo) הוא בית קפה-ביסטרו חלבי עם קפה, מאפים, ארוחות בוקר, פסטה ופיצה, ברחוב Mikonos 18, פסירי, ליד בית חב״ד. בהשגחת הרב מנדל הנדל: מהדרין, גלאט, חלב ישראל, פת ישראל, בישול ישראל (כרמ״א). שעות לפי הדף: ראשון 09:00-21:30; שני עד חמישי 08:00-21:30; שישי 08:00-15:00; מוצאי שבת — מפתיחה שעה אחרי צאת השבת ועד חצות.",
    source_url: "https://www.chabad.gr/restaurant",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "kosher",
    title: "אספן — ביסטרו איטלקי חלבי במלון במונסטירקי",
    content:
      "Aspen הוא ביסטרו איטלקי חלבי בכתובת Agathonos 8, אתונה 10551, בתוך מלון ASPENGR Monastiraki Hotel & Apartments. ארוחת בוקר כשרה מוגשת לאורחי המלון, והמסעדה פתוחה לקהל בהמשך היום. בהשגחת המרכז הרבני של אירופה (Rabbinical Center of Europe), חלב ישראל, פת ישראל, בישול ישראל. ההשגחה אינה חלה על חדרי המלון. שעות משתנות; הדף מפנה לעמוד הפייסבוק של המלון. אתר: monastirakihotel.gr.",
    source_url: "https://www.chabad.gr/restaurant",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "shabbat",
    title: "ארוחות ותפילות שבת בבית חב״ד אתונה",
    content:
      "ארוחות שבת בבית חב״ד אתונה מתקיימות במסעדה הכשרה של בית חב״ד (Aisopou 10) ויש להזמין אותן מראש בטופס באתר, או בטלפון +30-210-323-3825. לפי הדף (נבדק 17.12.2026): ארוחת ליל שבת למבוגר 40 יורו, לסטודנט 35, לילד בגילאי 5-12 30, לתינוק עד גיל 4 חינם; ארוחת צהריים בשבת 30/25/20 יורו בהתאמה. התשלום בכרטיס אשראי או במזומן, עד שישי 14:00, והדף מציין שאיש אינו נדחה בגלל מצב כלכלי. ארוחת הערב מוגשת בשתי ישיבות, ובביקוש גבוה גם בחצר בית חב״ד. אפשר לקחת נרות שבת מראש. הדף מציג שבתות מפרשת שופטים (אוגוסט 2026) עד מצורע (אפריל 2027); חגים נרשמים בטופס נפרד. מחירים ושעות עשויים להשתנות — לאמת בעת ההזמנה.",
    source_url: "https://www.chabad.gr/templates/articlecco_cdo/aid/4380495/jewish/Shabbat-Meals.htm",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "shabbat",
    title: "זמני שבת באתונה",
    content:
      "זמני כניסת ויציאת שבת משתנים כל שבוע — אין להסתמך על מספר קבוע. לזמנים מעודכנים באתונה: https://www.chabad.gr/calendar/candlelighting.htm/locationid/29/locationtype/1",
    source_url: "https://www.chabad.gr/calendar/candlelighting.htm/locationid/29/locationtype/1",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "athens",
    category: "kosher",
    title: "מוצרים כשרים ומשלוחים באתונה",
    content:
      "לפי בית חב״ד אתונה, E-Kosher.gr מוכר ארוחות מוכנות, מוצרים וקייטרינג כשרים, ומגיע גם לאיים בהזמנה של 3-5 ימים מראש לפחות. בסופרמרקטים רגילים יש רשימת מוצרים כשרים (קובץ PDF בדף בית חב״ד), וכדאי לבדוק בכל מוצר את רמת ההשגחה.",
    source_url: "https://www.chabad.gr/templates/articlecco_cdo/aid/668546/jewish/Frequently-Asked-Questions.htm",
    source_verified_on: VERIFIED_1217,
  },

  // --- Dubai / Abu Dhabi -------------------------------------------------------
  {
    destination: "dubai",
    category: "kosher",
    title: "מצב הכשרות בדובאי ובאבו דאבי",
    content:
      "לפי מדריך Totally Jewish Travel (עודכן 24.5.2026), אפשרויות הכשרות באמירויות הצטמצמו ושונו מאז 7 באוקטובר: חלק מהמקומות נסגרו או השהו שירות, ורבים מהמלונות שהגישו כשר בעבר אינם מגישים אותו באופן קבוע. בדובאי יש יותר מסעדות כשרות, קייטרינג, משלוחים ומכולות מאשר באבו דאבי. ההמלצה: לבחור מלון לפי מיקום ונוחות ולארגן ארוחות בנפרד, ולברר ישירות עם כל ספק את ההשגחה שלו, שעות הפעילות והזמינות. אין לכתוב או לאשר ״מלון כשר״ בדובאי בלי אישור עדכני.",
    source_url: "https://www.totallyjewishtravel.com/blog/jewish-travel-destinations-blog/kosher-vacation-in-the-uae-dubai-and-abu-dhabi",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "chabad",
    title: "חב״ד באמירויות — פרטי קשר",
    content:
      "חב״ד באמירויות (אתר chabadgulf.com, הכתובת הישנה chabad.ae מפנה אליו) משרתת את דובאי ואבו דאבי, וכן ערים נוספות במפרץ. הדף אינו מפרסם כתובות רחוב, לוח תפילות, שמות רבנים או פרטי ארוחות שבת. ערוץ הקשר הפומבי היחיד הוא טופס באתר ווואטסאפ +971-56-958-2971. מומלץ ליצור קשר לפני הנסיעה כדי לברר מקום, מניין וארוחות. רשימת מקומות האוכל הכשר של חב״ד המפרץ מפורטת בפריטים נפרדים.",
    source_url: "https://chabadgulf.com/",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "shabbat",
    title: "זמני שבת בדובאי ובאבו דאבי",
    content:
      "זמני כניסת ויציאת שבת משתנים כל שבוע — אין להסתמך על מספר קבוע. לזמנים מעודכנים בדובאי ובאבו דאבי יש לפתוח את דף חב״ד באמירויות: https://chabadgulf.com/ (הדף מציג את הזמנים של שתי הערים).",
    source_url: "https://chabadgulf.com/",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "shabbat",
    title: "תפילה, מניין וארוחות שבת באמירויות",
    content:
      "לפי Totally Jewish Travel (24.5.2026), מניינים בדובאי אולי קיימים אך אינם מובטחים; ארוחות שבת וחג, מניין ומקווה עשויים להיות זמינים וצריך לאשר אותם ישירות מול הספק. סיורים כשרים מאורגנים ותוכניות מלון עשויים לכלול סידורי שבת וחג. הדף אינו מציין ספק או מקום ספציפי.",
    source_url: "https://www.totallyjewishtravel.com/blog/jewish-travel-destinations-blog/kosher-vacation-in-the-uae-dubai-and-abu-dhabi",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "poi",
    title: "בית הכנסת על שם משה בן מימון באבו דאבי",
    content:
      "בבית המשפחה האברהמית (Abrahamic Family House) באבו דאבי, שנפתח ב-2023, פועל בית הכנסת על שם משה בן מימון לצד מסגד וכנסייה. הדף אינו נותן כתובת רחוב, ואינו מבטיח זמינות תפילה — יש לאשר מראש.",
    source_url: "https://www.totallyjewishtravel.com/blog/jewish-travel-destinations-blog/kosher-vacation-in-the-uae-dubai-and-abu-dhabi",
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "כשרות באבו דאבי: הזמנה מראש",
    content:
      "באבו דאבי יש פחות אפשרויות כשרות מבדובאי; לפי Totally Jewish Travel (24.5.2026) לרוב אפשר לארגן אוכל כשר מראש דרך ספקי קייטרינג או שירותי משלוח. הדף לא נוקב בשמות. אין לרשום מסעדה או ספק מסוים בלי אימות נפרד.",
    source_url: "https://www.totallyjewishtravel.com/blog/jewish-travel-destinations-blog/kosher-vacation-in-the-uae-dubai-and-abu-dhabi",
    source_verified_on: VERIFIED_1217,
  },
  // --- Dubai: kosher places listed by Chabad of the Gulf (round 3) ----------
  {
    destination: "dubai",
    category: "kosher",
    title: "רימון (Rimon) — סופרמרקט כשר בדובאי",
    content:
      "רימון (Rimon Kosher Supermarket) מופיע ברשימת הכשרות של חב״ד המפרץ כסופרמרקט כשר במרכז דובאי. לפי הרשימה, הבשר והעוף נושאים הכשר מהדרין. הדף אינו מציין מי נותן את ההשגחה על שאר המוצרים ואינו מפרסם שעות. מקורות משניים (אינם רשמיים) מציבים את החנות ב-Wasl Square, Al Safa 1, אך יש סתירה בין מקורות לגבי השכונה. לפי חב״ד, Meatos מוכר שם בימי חמישי ושישי. לוודא השגחה ושעות, כולל שישי, לפני ההגעה.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "Cafe Fantastico — בית קפה חלבי בשדרות שייח׳ זאייד",
    content:
      "Cafe Fantastico מופיע ברשימת חב״ד המפרץ כבית קפה חלבי כשר, ב-Mazaya Centre, 160 שדרות שייח׳ זאייד, דובאי. הדף אינו מציין מי נותן את ההשגחה, ואינו מפרסם שעות פתיחה (גם לא לשישי ושבת). לוודא השגחה ושעות לפני ההגעה.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "Kikko's — מסעדות בבזנס ביי",
    content:
      "Kikko's Sushi & Meat (Shop 02-G) ו-Shawarma Express by Kikkos מופיעים ברשימת חב״ד המפרץ כמסעדות כשרות בבזנס ביי (Business Bay), מול מלון Radisson Blu. הדף אינו מציין מי נותן את ההשגחה ואינו מפרסם שעות. לוודא השגחה ושעות לפני ההגעה, ובמיוחד האם פתוח בשישי ובשבת.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "Mosaica — מסעדה בקומה 31 במלון Sofitel Downtown",
    content:
      "Mosaica מופיעה ברשימת חב״ד המפרץ כמסעדה כשרה בקומה ה-31 של מלון Sofitel Downtown, דובאי. הדף אינו מציין מי נותן את ההשגחה, אם היא חלה על המסעדה בלבד או גם על המלון, ואינו מפרסם שעות. אין לראות בכך ״מלון כשר״. לוודא השגחה ושעות לפני ההגעה.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "La Boucherie — מסעדה בפאלם ג׳ומיירה",
    content:
      "La Boucherie מופיעה ברשימת חב״ד המפרץ כמסעדה כשרה בפאלם ג׳ומיירה, בניין 6, B2. הדף אינו מציין מי נותן את ההשגחה ואינו מפרסם שעות. לוודא השגחה ושעות לפני ההגעה.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
  {
    destination: "dubai",
    category: "kosher",
    title: "CHLEW DeliShop — דלי בג׳ומיירה 2",
    content:
      "CHLEW DeliShop מופיע ברשימת חב״ד המפרץ כדלי כשר ב-Beach Park Plaza Mall, ג׳ומיירה 2, קומה ראשונה, חנות 26. הדף אינו מציין מי נותן את ההשגחה ואינו מפרסם שעות. לוודא השגחה ושעות לפני ההגעה.",
    source_url: CHABAD_GULF_KOSHER,
    source_verified_on: VERIFIED_1217,
  },
];
