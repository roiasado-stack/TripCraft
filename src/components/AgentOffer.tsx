import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { Card, buttonClass } from "@/components/ui";
import { track } from "@/lib/analytics";
import {
  AGENT_CTA_LABEL,
  AGENT_DEMO_HREF,
  AGENT_LIMITS,
  AGENT_PRICE,
  AGENT_PRICE_VAT,
  PILOT_DAYS,
  PILOT_END_TERMS,
} from "@/lib/agent-offer";

const LIMITS: [string, string][] = [
  ["טיולים", `עד ${AGENT_LIMITS.activeTrips} טיולים פעילים במקביל. טיול שהסתיים לא נספר.`],
  ["לקוחות", "לקוח מוביל אחד לכל טיול, והוא מצרף בקישור את מי שנוסע איתו."],
  ["מסמכים", `עד ${AGENT_LIMITS.filesPerBuild} קבצים בבניית טיול, עד ${AGENT_LIMITS.fileMb}MB לקובץ.`],
  [
    "שימוש ב-AI",
    `עד תקרה בשווי ${AGENT_LIMITS.aiMonthlyUsd}$ בחודש ו-${AGENT_LIMITS.aiDailyUsd}$ ביום, כלולה במחיר. בתקרה ה-AI נעצר, ושאר המערכת ממשיכה לעבוד.`,
  ],
];

/** Price, pilot, limits and what happens after the pilot. Shown on /agents only. */
export function AgentOffer() {
  return (
    <section id="price" aria-labelledby="price-title" className="mx-auto max-w-3xl scroll-mt-4 px-4 pt-14 sm:px-6">
      <h2 id="price-title" className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl">
        כמה זה עולה
      </h2>
      <Card className="mt-5 p-6 sm:p-8">
        <p className="font-display text-3xl font-extrabold text-primary">{AGENT_PRICE}</p>
        <p className="mt-1 text-sm text-muted-foreground">{AGENT_PRICE_VAT}</p>

        <h3 className="mt-6 font-display text-lg font-bold">קודם פיילוט של {PILOT_DAYS} יום, בלי תשלום</h3>
        <ul className="mt-3 space-y-3">
          {["מתחילים עם טיול לקוח אמיתי אחד.", "בלי חיוב אוטומטי בסוף הפיילוט.", ...PILOT_END_TERMS].map((text) => (
            <li key={text} className="flex items-start gap-3 leading-relaxed">
              <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                <Check className="size-4" aria-hidden />
              </span>
              <span>{text}</span>
            </li>
          ))}
        </ul>

        <h3 className="mt-6 font-display text-lg font-bold">מה כלול ומה מוגבל</h3>
        <dl className="mt-2 divide-y divide-separator">
          {LIMITS.map(([label, text]) => (
            <div key={label} className="py-3 sm:flex sm:gap-4">
              <dt className="font-semibold sm:w-28 sm:shrink-0">{label}</dt>
              <dd className="leading-relaxed text-muted-foreground">{text}</dd>
            </div>
          ))}
        </dl>

        <Link
          to={AGENT_DEMO_HREF}
          onClick={() => track("click_agent_demo", { location: "price" })}
          className={buttonClass("primary", "lg", "mt-6 w-full sm:w-auto")}
        >
          {AGENT_CTA_LABEL}
        </Link>
      </Card>
    </section>
  );
}
