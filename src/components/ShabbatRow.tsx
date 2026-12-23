import { Flame } from "lucide-react";
import { useShareEnglish } from "@/hooks/use-share-english";
import { candleRule } from "@/lib/shabbat-days";
import type { ShabbatDay } from "@/lib/types";

/**
 * One day's candle lighting / havdalah / yom tov line, at the top of the day's card
 * on the itinerary screen and the public share page. `place` (share page only) says
 * which place the times are for, on the line itself.
 */
export function ShabbatRow({ day, eveOf, place }: { day: ShabbatDay; eveOf: ShabbatDay | null; place?: string }) {
  const en = useShareEnglish()?.shabbat;
  const name = (d: ShabbatDay) => (en ? (d.holiday_en ?? en.jewishHoliday) : d.holiday);
  const rule = candleRule(day);
  return (
    <div className="type-footnote flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/60 px-4 py-2 font-semibold print:break-inside-avoid">
      <Flame className="size-3.5 text-accent" aria-hidden />
      {day.holiday && <span>{name(day)}</span>}
      {eveOf && <span>{en ? en.eveOf(name(eveOf) ?? "") : `ערב ${name(eveOf)}`}</span>}
      {day.candles && (
        <span>
          {rule === "by"
            ? (en?.candles(day.candles) ?? `הדלקת נרות ${day.candles}`)
            : rule === "flame_by"
              ? (en?.candlesFlame(day.candles) ?? `הדלקת נרות ${day.candles}, מאש קיימת`)
              : (en?.candlesAfter(day.candles) ?? `הדלקת נרות לא לפני ${day.candles}, מאש קיימת`)}
        </span>
      )}
      {day.havdalah && <span>{en?.havdalah(day.havdalah) ?? `הבדלה ${day.havdalah}`}</span>}
      {!day.candles && !day.havdalah && <span>{en?.shabbatOrHoliday ?? "שבת / חג"}</span>}
      {place && (
        <span className="min-w-0 font-normal text-muted-foreground [overflow-wrap:anywhere]">
          <bdi>{place}</bdi>
        </span>
      )}
    </div>
  );
}
