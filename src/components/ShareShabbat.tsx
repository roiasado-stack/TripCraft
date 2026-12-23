import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { InsetGroup, Spinner, Switch } from "@/components/ui";
import { useToast } from "@/hooks/use-toast";
import { saveShareShabbatTimes, shareShabbatFailureMessage } from "@/lib/ai";
import { supabase } from "@/lib/supabase";
import type { SharedTripPayload, Trip } from "@/lib/types";

/**
 * "Show Shabbat times" on the public link (migration 033): off until the owner turns it
 * on, and never suggested from who is on the trip. Rendered by ShareSheet for a shared
 * trip, to its owner only.
 */
export function ShareShabbat({ trip, onChange }: { trip: Trip; onChange: (patch: Partial<Trip>) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"times" | "off" | null>(null);
  // Whether the public page really shows times now, read from the page's own payload.
  // False = the destination or dates changed since. Null = not known (yet).
  const [live, setLive] = useState<boolean | null>(null);
  const on = Boolean(trip.show_shabbat_times);

  const readLive = useCallback(async () => {
    const { data } = await supabase.rpc("get_shared_trip", { p_slug: trip.share_slug });
    return data ? Boolean((data as SharedTripPayload).shabbat) : null;
  }, [trip.share_slug]);

  useEffect(() => {
    if (!on) return;
    let current = true;
    setLive(null);
    readLive().then((v) => current && setLive(v));
    return () => {
      current = false;
    };
  }, [on, readLive, trip.destination, trip.start_date, trip.end_date]);

  /** Fetches the times on the server first; null (after a toast saying why) when there are none. */
  const fetchTimes = async () => {
    const res = await saveShareShabbatTimes(trip.id);
    if (!res.ok) toast.error(shareShabbatFailureMessage(res.reason));
    return res.ok ? res : null;
  };

  const turnOn = async () => {
    setBusy("times");
    try {
      const saved = await fetchTimes();
      if (!saved) return;
      // Read back: the database clears the switch if the trip was unshared meanwhile.
      const { data, error } = await supabase
        .from("trips")
        .update({ show_shabbat_times: true })
        .eq("id", trip.id)
        .select("show_shabbat_times")
        .maybeSingle();
      if (error || !data?.show_shabbat_times) {
        toast.error("לא הצלחנו לעדכן. נסו שוב.");
        return;
      }
      onChange({ show_shabbat_times: true });
      // The place the map matched: "San Jose" may be the wrong one, and only the owner can tell.
      toast.success(saved.place ? `זמני השבת מוצגים בקישור הציבורי, לפי: ${saved.place}` : "זמני השבת מוצגים בקישור הציבורי");
    } finally {
      setBusy(null);
    }
  };

  const turnOff = async () => {
    setBusy("off");
    const { data, error } = await supabase
      .from("trips")
      .update({ show_shabbat_times: false })
      .eq("id", trip.id)
      .select("id")
      .maybeSingle();
    setBusy(null);
    if (error || !data) {
      toast.error("לא הצלחנו לעדכן. נסו שוב.");
      return;
    }
    onChange({ show_shabbat_times: false });
    toast.success("זמני השבת הוסרו מהקישור הציבורי");
  };

  const refresh = async () => {
    setBusy("times");
    try {
      const saved = await fetchTimes();
      if (!saved) return;
      const now = await readLive();
      setLive(now);
      if (now) toast.success(saved.place ? `זמני השבת עודכנו, לפי: ${saved.place}` : "זמני השבת עודכנו");
      else toast.error("לא הצלחנו לעדכן את הזמנים. נסו שוב.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section>
      <InsetGroup>
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
          <div className="type-headline min-w-0 flex-1">להציג זמני שבת</div>
          {busy === "times" && <Spinner className="size-4" />}
          <Switch checked={on} onChange={on ? turnOff : turnOn} disabled={busy !== null} label="להציג זמני שבת" />
        </div>
        {on && live === false && (
          <>
            <p role="status" className="type-footnote px-4 py-3">
              היעד או התאריכים השתנו, ולכן הזמנים לא מוצגים כרגע בקישור.
            </p>
            <button
              type="button"
              onClick={refresh}
              disabled={busy !== null}
              className="type-headline flex min-h-12 w-full items-center gap-3 px-4 py-3 text-start text-primary transition-colors active:bg-foreground/5 disabled:opacity-60"
            >
              <RefreshCw className="size-5" aria-hidden />
              רענון הזמנים
            </button>
          </>
        )}
      </InsetGroup>
      <p className="type-footnote mt-1.5 px-4 text-muted-foreground [overflow-wrap:anywhere]">
        הדלקת נרות, הבדלה וחגים לימי הטיול, לפי היעד <bdi>{trip.destination}</bdi>. כל מי שיש לו את הקישור יראה אותם.
      </p>
    </section>
  );
}
