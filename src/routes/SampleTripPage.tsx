import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { SharedTripView, Section } from "@/components/SharedTripView";
import { Card, GroupedList, ListRow, buttonClass } from "@/components/ui";
import { track } from "@/lib/analytics";
import { AGENT_CTA_LABEL, AGENT_DEMO_HREF, AGENT_PRICE, AGENT_PRICE_VAT, PILOT_DAYS } from "@/lib/agent-offer";
import { recordDemoOpen } from "@/lib/demo-source";
import { SAMPLE_AGENCY_LOGO, SAMPLE_DOCUMENT_HREF, SAMPLE_TRIP } from "@/lib/sample-trip";

/*
 * The one public sample trip every "see an example" link opens: the same view a real client gets
 * (SharedTripView), filled with a made-up trip. No login and no table reads; the only call is
 * recordDemoOpen, which stores the link's code and the time.
 */
export default function SampleTripPage() {
  const { search } = useLocation();

  // The router keeps the scroll position of the page we came from (often a footer link).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    void recordDemoOpen(search);
  }, [search]);

  return (
    <div className="bg-background">
      <div className="mx-auto flex max-w-lg items-center justify-between gap-3 px-4 pt-3 print:hidden">
        <p className="text-xs text-muted-foreground">דוגמה: כך הלקוח שלכם רואה את הטיול</p>
        <Link
          to="/agents"
          className="-me-2 inline-flex min-h-11 shrink-0 items-center gap-1 px-2 text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <ArrowRight className="size-4" />
          לדף הסוכנים
        </Link>
      </div>

      <SharedTripView
        shared={SAMPLE_TRIP}
        agencyLogo={SAMPLE_AGENCY_LOGO}
        beforeFooter={
          <>
            <Section title="מסמכים">
              <GroupedList>
                <ListRow
                  to={SAMPLE_DOCUMENT_HREF}
                  leading={
                    <span className="grid size-10 place-items-center rounded-xl bg-muted text-lg" aria-hidden>
                      🏨
                    </span>
                  }
                  title="אישור הזמנת מלון (דוגמה)"
                  subtitle="Hotel Esempio Roma"
                />
              </GroupedList>
              <p className="mt-2 px-1 text-xs text-muted-foreground">
                בטיול אמיתי המסמכים נפתחים רק ללקוח שהצטרף לטיול, ולא למי שיש לו רק את הקישור.
              </p>
            </Section>

            <Card className="mt-10 p-6 text-center print:hidden">
              <h2 className="font-display text-xl font-extrabold leading-snug">רוצים דף כזה עם הלוגו של הסוכנות שלכם?</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                פיילוט {PILOT_DAYS} יום בלי תשלום ובלי חיוב אוטומטי בסופו. אחר כך {AGENT_PRICE}, {AGENT_PRICE_VAT}.
              </p>
              <Link
                to={AGENT_DEMO_HREF}
                onClick={() => track("click_agent_demo", { location: "sample_trip" })}
                className={buttonClass("primary", "lg", "mt-4 w-full")}
              >
                {AGENT_CTA_LABEL}
              </Link>
            </Card>
          </>
        }
      />
    </div>
  );
}
