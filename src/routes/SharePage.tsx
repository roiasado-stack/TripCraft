import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Wand2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase";
import type { SharedTripPayload } from "@/lib/types";
import { Button, FullSpinner } from "@/components/ui";
import { SharedTripView } from "@/components/SharedTripView";
import { agencyPageTitle } from "@/lib/share-og";
import { settleForPrint, shouldAutoPrint } from "@/lib/share-print";
import { AGENCY_LOGO_BUCKET, isAgencyLogoPath } from "@/lib/agency-brand";
import { ShareEnglishContext } from "@/hooks/use-share-english";
import { isEnglishShare, SHARE_EN } from "@/lib/share-english";
import { tripLimitMessage } from "@/lib/trip-quota";

export default function SharePage() {
  // `?lang=en` shows this page in English for agencies abroad (share-english.ts).
  const en = isEnglishShare(useLocation().search) ? SHARE_EN : null;
  return (
    <ShareEnglishContext.Provider value={en}>
      <div lang={en ? "en" : undefined} dir={en ? "ltr" : undefined}>
        <SharedTrip en={en} />
      </div>
    </ShareEnglishContext.Provider>
  );
}

function SharedTrip({ en }: { en: typeof SHARE_EN | null }) {
  const { slug } = useParams();
  const { search } = useLocation();
  const [shared, setShared] = useState<SharedTripPayload | null>(null);
  const [trying, setTrying] = useState(false);
  const { session } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  // "Try it yourself" (migration 016): a signed-out visitor gets an anonymous
  // session, then a personal copy of this showcase to edit. A second click
  // returns the same copy.
  const tryIt = async () => {
    if (!slug) return;
    setTrying(true);
    try {
      if (!session) {
        const { error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
      }
      const { data, error } = await supabase.rpc("clone_showcase_trip", { p_slug: slug });
      if (error || !data) throw error ?? new Error("no_trip");
      navigate(`/trip/${data as string}`);
    } catch (e) {
      console.error(e);
      // A signed-in private account at its one trip, copying a private user's showcase (029).
      toast.error(tripLimitMessage(e) ?? "לא הצלחנו לפתוח עותק לניסיון. נסו שוב בעוד רגע.");
      setTrying(false);
    }
  };
  const [state, setState] = useState<"loading" | "ready" | "notfound">("loading");

  // Toasts and overlays render outside this page's wrapper, so the document
  // itself turns English while the page is open, and back to Hebrew after.
  useEffect(() => {
    if (!en) return;
    const root = document.documentElement;
    root.lang = "en";
    root.dir = "ltr";
    return () => {
      root.lang = "he";
      root.dir = "rtl";
    };
  }, [en]);

  useEffect(() => {
    (async () => {
      if (!slug) return;
      // One slug-gated RPC (migration 013): anonymous visitors have no table
      // access, so the trip can't be listed without its link.
      const { data } = await supabase.rpc("get_shared_trip", { p_slug: slug });
      if (!data) {
        setState("notfound");
        return;
      }
      setShared(data as SharedTripPayload);
      setState("ready");
    })();
  }, [slug]);

  // Tab title. An agency's page names the trip and the agency in both
  // languages, never TripCraft; other pages keep index.html's title, or the
  // English one with ?lang=en once we know the trip isn't an agency's.
  useEffect(() => {
    const next = (shared && agencyPageTitle(shared)) ?? (en && state !== "loading" ? en.pageTitle : null);
    if (!next) return;
    const prev = document.title;
    document.title = next;
    return () => {
      document.title = prev;
    };
  }, [en, shared, state]);

  // `?print=1` (the agency's "PDF ללקוח"): open the print dialog once, after the
  // trip is on screen and its photos and fonts have settled.
  const printed = useRef(false);
  useEffect(() => {
    if (!shouldAutoPrint({ search, state, printed: printed.current })) return;
    let cancelled = false;
    void settleForPrint().then(() => {
      if (cancelled || printed.current) return;
      printed.current = true;
      window.print();
    });
    return () => {
      cancelled = true;
    };
  }, [search, state]);

  if (state === "loading") return <FullSpinner label={en?.loading ?? "טוען טיול…"} />;
  if (state === "notfound" || !shared)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="text-5xl">🔒</div>
        <h1 className="type-title">{en?.notFoundTitle ?? "הטיול לא זמין"}</h1>
        <p className="type-footnote text-muted-foreground">{en?.notFoundBody ?? "ייתכן שהקישור שגוי או שהשיתוף בוטל."}</p>
      </div>
    );

  // Only a path comes from the server; the URL is always our own project's.
  const logoPath = shared.agency?.logo_path;
  const agencyLogo = isAgencyLogoPath(logoPath)
    ? supabase.storage.from(AGENCY_LOGO_BUCKET).getPublicUrl(logoPath).data.publicUrl
    : null;

  return (
    <SharedTripView
      shared={shared}
      agencyLogo={agencyLogo}
      afterHero={
        /* "Try it yourself" opens the full app, which is Hebrew only. */
        shared.trip.is_showcase && !en ? (
          <div className="mt-4 flex flex-col gap-2 rounded-2xl bg-card p-5 text-center text-card-foreground print:hidden">
            <div className="type-headline">רוצים לנסות בעצמכם?</div>
            <p className="type-footnote text-muted-foreground">
              קבלו עותק אישי של הטיול הזה, שנו מה שבא לכם ונסו את הסוכן החכם. בלי הרשמה.
            </p>
            <Button size="lg" variant="accent" loading={trying} onClick={tryIt}>
              <Wand2 className="size-5" />
              נסו בעצמכם
            </Button>
          </div>
        ) : null
      }
    />
  );
}
