# העלאה לפרודקשן: לפני הגל הראשון (PR 93)

נכתב ב-28.12.2026. שום צעד כאן עוד לא רץ. הסדר חשוב: מסד נתונים, פונקציות, אתר.
כל הצעדים בפרויקט `TripCraft` (`fclfhzuqlvdelcsrroql`), לא ב-`TripCraft-dev`.

**מה עולה:** דוגמה אחת לכל האתר, מחיר ופיילוט בדף הסוכנים, רישום פתיחות לפי קישור, חסימה בסוף פיילוט.
עולה איתו גם PR 89 (הודעה ברורה על קובץ שאי אפשר לקרוא), שמחכה בענף הפיתוח מ-22.12.

## 1. בדיקה לפני שמתחילים

ב-SQL Editor. רק קורא, לא משנה כלום. שתי העמודות הראשונות צריכות להיות `true`, והשלישית `false`:

```sql
SELECT to_regclass('public.demo_requests') IS NOT NULL AS has_031,
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'transfers' AND column_name = 'pickup_local') AS has_032,
  to_regclass('public.demo_opens') IS NOT NULL AS has_033;
```

תוצאה אחרת: לעצור.

## 2. מיזוג ל-`production`

```powershell
Set-Location C:\Users\user\tc-release
```

```powershell
git pull; git fetch origin; git log --oneline --first-parent production..origin/agent-chat
```

ברשימה צריכות להיות שלוש שורות בלבד: PR 93, PR 89 ו-`support-manager`. אם יש עוד משהו: לעצור.

```powershell
git merge --no-ff origin/agent-chat -m "Release: before the first wave of agents (#93)"
```

```powershell
git push origin production
```

הדחיפה לא מעלה את האתר. האתר עולה רק בצעד 5.

## 3. מסד הנתונים

להעתיק, להדביק ב-SQL Editor ולהריץ. לחכות לתוצאה לפני הקובץ הבא.

```powershell
Get-Content -Raw -Encoding UTF8 C:\Users\user\tc-release\supabase\migrations\033_demo_opens.sql | Set-Clipboard
```

```powershell
Get-Content -Raw -Encoding UTF8 C:\Users\user\tc-release\supabase\migrations\034_agent_pilot_end.sql | Set-Clipboard
```

כל אחד צריך להסתיים ב-**אפס שורות**. שורה שמופיעה היא תיאור של בעיה: לעצור.

ואז לוודא שאף סוכן קיים לא קיבל תאריך סיום. כל מי שכבר אושר צריך להיות `custom`, בלי תאריך (בקשה שעוד ממתינה נשארת `pilot` בלי תאריך):

```sql
SELECT agency_name, status, terms, pilot_ends_on FROM public.agent_accounts ORDER BY requested_at;
```

## 4. פונקציות

```powershell
npx.cmd supabase functions deploy ask --project-ref fclfhzuqlvdelcsrroql
```

```powershell
npx.cmd supabase functions deploy generate --project-ref fclfhzuqlvdelcsrroql
```

## 5. האתר

מתוך `C:\Users\user\tc-release`:

```powershell
npx.cmd vercel deploy --prod
```

## 6. בדיקה באתר החי

מהטלפון, בחלון פרטי. אם רואים גרסה ישנה: לרענן.

1. `https://tripcraft.co.il/agents`: מופיעים 99 ₪, 30 יום והמגבלות.
2. `https://tripcraft.co.il/sample-trip?src=release-check`: הדוגמה והמסמך נפתחים.
3. בחשבון המנהל, `/admin/monitoring`: מופיעה פתיחה אחת של `release-check`.
4. קישור `/share/…` של לקוח אמיתי נפתח כרגיל.
5. סוכן קיים נכנס ל-`/agency` בלי הודעת חסימה.
6. פניית הדגמה אחת מ-`/agents`, בשם "בדיקה" ועם המייל שלך. צריכים להגיע שני מיילים: אחד לפונה ואחד לצוות (`DEMO_NOTIFY_EMAIL`).

## 7. תג ותנאי הסוכנים

```powershell
git tag prod-YYYY-MM-DD; git push origin prod-YYYY-MM-DD
```

ב-`/admin/agents`, לעבור על כל סוכן קיים ולהחליט על תנאים. מי שלא נוגעים בו לא ייחסם.
מהרגע הזה, **אישור של סוכן חדש מתחיל אוטומטית פיילוט של 30 יום**. מי שהובטחו לו 3 חודשים צריך תאריך סיום ידני.

## אם משהו משתבש

- **סוכן נחסם בטעות:** ב-`/admin/agents` להעביר אותו ל"תנאים אישיים". לביטול כל החסימות בבת אחת:

  ```sql
  UPDATE public.agent_accounts SET terms = 'custom', pilot_ends_on = NULL WHERE terms = 'pilot';
  ```

- **האתר שבור:** ב-Vercel, Instant Rollback לפריסה הקודמת. האתר הישן עובד גם עם מסד הנתונים החדש.
- **הפונקציות שבורות:** לפרוס אותן שוב מהתג הקודם, `prod-2026-12-20b`.
- את 033 ו-034 לא צריך לבטל.
