import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Badge, Card, buttonClass } from "@/components/ui";
import { SAMPLE_TRIP, SAMPLE_TRIP_HREF } from "@/lib/sample-trip";
import { formatHeb } from "@/lib/trip-options";

/** The sample trip's one document: an invented hotel confirmation, marked as such. Static and public. */
export default function SampleDocumentPage() {
  // The router keeps the scroll position of the page we came from.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const [stay] = SAMPLE_TRIP.stays;
  const rows: [string, string][] = [
    ["מלון", stay.hotel_name],
    ["מיקום", "ליד תחנת טרמיני, רומא"],
    ["כניסה", formatHeb(stay.check_in)],
    ["יציאה", formatHeb(stay.check_out)],
    ["לילות", "4"],
    ["חדר", "חדר משפחתי, 2 מבוגרים + 2 ילדים"],
    ["מספר הזמנה", "EXAMPLE-0000"],
  ];

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-lg px-4 pb-12 pt-3">
        <Link
          to={SAMPLE_TRIP_HREF}
          className="-ms-2 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <ArrowRight className="size-4" />
          חזרה לטיול
        </Link>

        <Card className="mt-2 p-6">
          <div className="flex items-start justify-between gap-3">
            <h1 className="font-display text-xl font-extrabold">אישור הזמנת מלון</h1>
            <Badge tone="sun">דוגמה</Badge>
          </div>
          <dl className="mt-5 divide-y divide-separator">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-3">
                <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
                <dd className="min-w-0 text-end font-semibold [overflow-wrap:anywhere]">
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
            מסמך להמחשה בלבד. המלון וההזמנה אינם אמיתיים.
          </p>
        </Card>

        <Link to={SAMPLE_TRIP_HREF} className={buttonClass("outline", "lg", "mt-5 w-full")}>
          חזרה לטיול
        </Link>
      </main>
    </div>
  );
}
