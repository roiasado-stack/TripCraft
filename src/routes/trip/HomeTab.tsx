import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CopyPlus, ExternalLink, Eye, Megaphone, MessageCircle, Plane, Sparkles, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import type { Flight, ItineraryItem, Stay } from "@/lib/types";
import { useTrip } from "./TripLayout";
import { can } from "@/lib/permissions";
import { TripHeader } from "@/components/TripHeader";
import { TripAgencyBanner } from "@/components/TripAgencyBanner";
import { TripUpdates } from "@/components/TripUpdates";
import { PhotoAlbumCard } from "@/components/PhotoAlbumCard";
import { GuideCard } from "@/components/GuideCard";
import { TripMuteRow } from "@/components/TripMuteRow";
import { Button, Field, GroupedList, Input, ListRow, Modal, Spinner } from "@/components/ui";
import {
  dayShift,
  templateChecklist,
  templateItinerary,
  templateStays,
  templateSuggestions,
  templateTrip,
} from "@/lib/trip-template";
import { atTripLimit, tripLimitMessage } from "@/lib/trip-quota";
import { useTripQuota } from "@/hooks/use-trip-quota";
import { itineraryCategory } from "@/lib/trip-options";
import { flightStamp, isUpcomingFlight } from "@/lib/flight-display";
import {
  countdownLabel,
  dateRangeHeb,
  dayCount,
  daysFrom,
  localDateString,
  tripLength,
  tripPhase,
} from "@/lib/trip-dates";
import { cn } from "@/lib/utils";
import { searchDestinationPhoto } from "@/lib/ai";
import { isPhotoUrl, isTripPhotoUrl } from "@/lib/photo-url";
import { ImageCredit } from "@/components/MediaCard";
import { DateInput } from "@/components/DateInput";

export default function HomeTab() {
  const { trip, role, participants, agency, openShare, reloadTrip } = useTrip();
  const [flights, setFlights] = useState<Flight[]>([]);
  const [stays, setStays] = useState<Stay[]>([]);
  const [today, setToday] = useState<ItineraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [duplicating, setDuplicating] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [newStart, setNewStart] = useState("");
  const [composeRequest, setComposeRequest] = useState(0);
  const { user, isAnonymous, isAgent } = useAuth();
  const toast = useToast();
  // Duplicating makes a new trip the current user owns: hidden for a private account
  // that already has its one trip (migration 029).
  const { quota } = useTripQuota();
  const navigate = useNavigate();

  /**
   * Copies the trip as a clean template: route, hotels, suggestions and the group
   * checklist, with every date moved to the chosen start. Nothing that belongs to
   * the previous client comes along (#47) — the rules live in @/lib/trip-template.
   */
  const duplicate = async () => {
    if (!user) return;
    setDuplicating(true);
    const days = dayShift(trip.start_date, newStart);
    let newId: string | null = null;
    try {
      const { data: created, error } = await supabase
        .from("trips")
        .insert({ ...templateTrip(trip as unknown as Record<string, unknown>, days), user_id: user.id })
        .select("id")
        .single();
      if (error || !created) throw error ?? new Error("no trip");
      const id = (created as { id: string }).id;
      newId = id;

      const read = async (table: string) => {
        const { data, error: e } = await supabase.from(table).select("*").eq("trip_id", trip.id);
        if (e) throw e;
        return (data as Record<string, unknown>[]) ?? [];
      };
      const write = async (table: string, rows: Record<string, unknown>[]) => {
        if (!rows.length) return;
        const { error: e } = await supabase.from(table).insert(rows);
        if (e) throw e;
      };
      const [items, stays, suggestions, checklist] = await Promise.all([
        read("itinerary_items"),
        read("stays"),
        read("suggestions"),
        read("checklist_items"),
      ]);
      await Promise.all([
        write("itinerary_items", templateItinerary(items, id, days)),
        write("stays", templateStays(stays, id, days)),
        write("suggestions", templateSuggestions(suggestions, id)),
        write("checklist_items", templateChecklist(checklist, id)),
      ]);

      setDupOpen(false);
      toast.success("נוצר טיול חדש מהתבנית 🎉");
      navigate(`/trip/${id}`);
    } catch (e) {
      console.error(e);
      // Don't leave a half-built trip behind (its child rows cascade).
      if (newId) await supabase.from("trips").delete().eq("id", newId);
      toast.error(tripLimitMessage(e) ?? "השכפול נכשל. נסה שוב.");
    } finally {
      setDuplicating(false);
    }
  };

  // The destination photo: looked up once by someone who can edit the trip (viewers
  // and demo visitors never spend an AI call), saved on the trip, then shown to all.
  const heroPhoto = isTripPhotoUrl(trip.image_url) ? trip.image_url : null;
  const canEdit = can(role, "edit");
  useEffect(() => {
    if (heroPhoto || !canEdit || isAnonymous || !trip.destination.trim()) return;
    if (photoLookups.has(trip.id) || recentMiss(trip.id)) return;
    photoLookups.add(trip.id);
    (async () => {
      const { url, definite } = await searchDestinationPhoto(trip.id, trip.destination);
      // Only a definite "no photo" is remembered for a week; a passing failure
      // (daily cap, network) is retried next session.
      if (!url || !isTripPhotoUrl(url)) return definite ? rememberMiss(trip.id) : undefined;
      const { error } = await supabase.from("trips").update({ image_url: url }).eq("id", trip.id);
      if (!error) await reloadTrip();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id, heroPhoto, canEdit, isAnonymous]);

  useEffect(() => {
    (async () => {
      // The traveller's own day — UTC's date is still yesterday at 6am in Bangkok.
      const todayStr = localDateString(new Date());
      const [f, s, it] = await Promise.all([
        supabase.from("flights").select("*").eq("trip_id", trip.id).order("depart_at"),
        supabase.from("stays").select("*").eq("trip_id", trip.id).order("check_in"),
        supabase.from("itinerary_items").select("*").eq("trip_id", trip.id).eq("day_date", todayStr).order("sort_order"),
      ]);
      setFlights((f.data as Flight[]) ?? []);
      setStays((s.data as Stay[]) ?? []);
      setToday((it.data as ItineraryItem[]) ?? []);
      setLoading(false);
    })();
  }, [trip.id]);

  const now = new Date();
  const phase = tripPhase(trip, now);
  const toStart = daysFrom(trip.start_date, now);
  const toEnd = daysFrom(trip.end_date ?? trip.start_date, now);
  const length = tripLength(trip.start_date, trip.end_date);
  const range = dateRangeHeb(trip.start_date, trip.end_date, now);

  let headline: string;
  let detail: string;
  if (toStart === null) {
    headline = "התאריכים עוד פתוחים";
    detail = "בינתיים אפשר לבנות מסלול ולאסוף המלצות";
  } else if (phase === "upcoming") {
    headline = toStart === 1 ? "מחר יוצאים" : countdownLabel(toStart);
    detail = [range, length ? dayCount(length) : null].filter(Boolean).join(" · ");
  } else if (phase === "now") {
    const day = 1 - toStart;
    headline = length ? `יום ${day} מתוך ${length}` : `יום ${day} בטיול`;
    // Without an end date we don't know when it ends — say nothing rather than guess.
    detail = !trip.end_date
      ? ""
      : toEnd === 0
        ? "זה היום האחרון"
        : toEnd === 1
          ? "מחר היום האחרון"
          : `עוד ${dayCount(toEnd ?? 0)}`;
  } else {
    headline = "הטיול הסתיים";
    detail = range;
  }

  // Only a flight still ahead counts — after the trip there is no "next" one.
  // Ordering and "still ahead" use the instant; the label below uses the ticket's own clock.
  const nextFlight = flights.find((f) => isUpcomingFlight(f, new Date()));
  const travelSummary = loading
    ? undefined
    : [
        flights.length ? (flights.length === 1 ? "טיסה אחת" : `${flights.length} טיסות`) : null,
        stays.length ? (stays.length === 1 ? "מלון אחד" : `${stays.length} מלונות`) : null,
      ]
        .filter(Boolean)
        .join(" · ") || "עוד לא הוזנו";

  return (
    <div className="px-4">
      <TripHeader trip={trip} onShare={openShare} />
      <TripAgencyBanner agency={agency} compact className="mb-3" />

      {/* Hero: where and when, in one calm statement */}
      <section
        className={cn(
          "relative overflow-hidden rounded-3xl text-white",
          heroPhoto ? "flex min-h-56 items-end" : "bg-gradient-sea",
        )}
      >
        {heroPhoto ? (
          <>
            <img src={heroPhoto} alt={trip.destination} className="absolute inset-0 size-full object-cover" />
            {/* Dark at the bottom where the text sits — npm run rules checks it against a white photo. */}
            <div className="hero-scrim pointer-events-none absolute inset-0" />
            <ImageCredit imageUrl={heroPhoto} />
          </>
        ) : (
          <div className="pointer-events-none absolute -top-10 -left-10 size-40 rounded-full bg-white/10 blur-2xl" />
        )}
        <div className="relative w-full px-5 py-6">
          {/* The destination is already in the header right above — no need to repeat it. */}
          <h2 className="type-large-title">{headline}</h2>
          {detail && <p className="type-body mt-1 font-medium text-white">{detail}</p>}
        </div>
      </section>

      {/* Today — only while the trip is on */}
      {phase === "now" && !loading && (
        <GroupedList
          className="mt-6"
          title={`היום · ${now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })}`}
        >
          {today.length === 0 ? (
            <ListRow
              to="itinerary"
              title="אין עדיין תוכניות להיום"
              subtitle={can(role, "edit") ? "הוספה למסלול" : "למסלול המלא"}
            />
          ) : (
            today.map((it) => (
              <ListRow
                key={it.id}
                to="itinerary"
                leading={
                  <span className="grid size-9 place-items-center rounded-xl bg-primary-soft text-lg">
                    {itineraryCategory(it.category).emoji}
                  </span>
                }
                title={it.title}
                subtitle={it.start_time ? it.start_time.slice(0, 5) : undefined}
              />
            ))
          )}
        </GroupedList>
      )}

      {/* The agent who owns this trip: send it to the client, see the client's page, post an update. */}
      {isAgent && can(role, "manage") && (
        <GroupedList className="mt-6" title="ללקוח">
          <ListRow
            to={`/agency/trips/${trip.id}/send`}
            leading={<IconTile icon={<MessageCircle className="size-[18px]" />} />}
            title="שליחה ללקוח"
            subtitle="וואטסאפ עם דף הטיול וקישור הצטרפות"
          />
          {trip.is_shared && trip.share_slug ? (
            <a
              href={`/share/${trip.share_slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors active:bg-muted/70"
            >
              <IconTile icon={<Eye className="size-[18px]" />} />
              <span className="type-headline min-w-0 flex-1">מה הנוסעים רואים</span>
              <ExternalLink className="size-4 shrink-0 text-muted-foreground/60" aria-hidden />
            </a>
          ) : (
            <ListRow
              leading={<IconTile icon={<Eye className="size-[18px]" />} />}
              title="מה הנוסעים רואים"
              subtitle="דף הטיול ייפתח כשתשלחו אותו ללקוח"
              className="opacity-60"
            />
          )}
          <button
            type="button"
            onClick={() => setComposeRequest((n) => n + 1)}
            className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start transition-colors active:bg-muted/70"
          >
            <IconTile icon={<Megaphone className="size-[18px]" />} tone="accent" />
            <span className="min-w-0 flex-1">
              <span className="type-headline block">שליחת עדכון לנוסעים</span>
              <span className="type-footnote block text-muted-foreground">מופיע בדף הטיול ואצל כל מי שהצטרף</span>
            </span>
          </button>
        </GroupedList>
      )}

      <TripUpdates tripId={trip.id} role={role} className="mt-6" composeRequest={composeRequest} />

      <GroupedList className="mt-6">
        <ListRow
          to="people"
          leading={<IconTile icon={<Users className="size-[18px]" />} />}
          title="משתתפים"
          trailing={<span className="type-body tabular-nums">{participants.length}</span>}
        />
        <ListRow
          to="transport"
          leading={<IconTile icon={<Plane className="size-[18px]" />} />}
          title="טיסות ולינה"
          subtitle={travelSummary}
        />
        <ListRow
          to="ask"
          leading={<IconTile icon={<Sparkles className="size-[18px]" />} tone="accent" />}
          title="שאל את הסוכן"
          subtitle="שאלות והמלצות בהתאמה לטיול שלך"
        />
      </GroupedList>

      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        nextFlight && (
          <GroupedList className="mt-6" title={nextFlight.direction === "inbound" ? "טיסת חזור" : "הטיסה הקרובה"}>
            <ListRow
              to="transport"
              leading={<IconTile icon={<Plane className="size-[18px]" />} />}
              // Flights read left-to-right everywhere (TLV → FCO), Hebrew names included.
              title={
                // Each airport isolated, so a Hebrew name keeps its own word order.
                <span dir="ltr">
                  <bdi>{nextFlight.from_airport || "—"}</bdi> → <bdi>{nextFlight.to_airport || "—"}</bdi>
                </span>
              }
              subtitle={
                [
                  [nextFlight.airline, nextFlight.flight_number].filter(Boolean).join(" "),
                  flightStamp(nextFlight.depart_local, nextFlight.depart_at, "he"),
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
            />
          </GroupedList>
        )
      )}

      <GuideCard trip={trip} className="mt-6" />

      <PhotoAlbumCard trip={trip} editable={can(role, "edit")} className="mt-6" />

      {!loading && stays.length > 0 && (
        <GroupedList className="mt-6" title="לינה">
          {stays.map((s) => (
            <ListRow
              key={s.id}
              to="transport"
              title={s.hotel_name}
              subtitle={dateRangeHeb(s.check_in, s.check_out, now) || undefined}
            />
          ))}
        </GroupedList>
      )}

      <div className="mt-6 divide-y divide-separator overflow-hidden rounded-2xl bg-card">
        <TripMuteRow tripId={trip.id} />
        {canEdit && !isAnonymous && !atTripLimit(quota) && (
          <button
            type="button"
            onClick={() => {
              setNewStart("");
              setDupOpen(true);
            }}
            className="type-headline flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start text-primary transition-colors active:bg-muted/70"
          >
            <CopyPlus className="size-5" />
            שכפול הטיול כתבנית חדשה
          </button>
        )}
      </div>

      <Modal
        open={dupOpen}
        onClose={() => !duplicating && setDupOpen(false)}
        title="שכפול כתבנית חדשה"
        footer={
          <>
            <Button variant="ghost" className="flex-1" disabled={duplicating} onClick={() => setDupOpen(false)}>
              ביטול
            </Button>
            <Button className="flex-1" loading={duplicating} onClick={duplicate}>
              יצירת טיול חדש
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            יועתקו המסלול, המלונות, ההמלצות והצ'קליסט המשותף. לא יועתקו משתתפים, טיסות, העברות, מספרי
            הזמנה והערות — כדי שפרטי הלקוח הקודם לא יעברו לטיול החדש.
          </p>
          {trip.start_date ? (
            <Field label="תאריך התחלה חדש" hint="כל התאריכים יזוזו בהתאם. בלי תאריך — התאריכים יישארו כמו בטיול המקורי.">
              <DateInput label="תאריך התחלה חדש" value={newStart} onChange={setNewStart} />
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">לטיול הזה אין תאריך התחלה, ולכן התאריכים יועתקו כמו שהם.</p>
          )}
        </div>
      </Modal>
    </div>
  );
}

/** iOS Settings-style rounded square behind a row's icon. */
function IconTile({ icon, tone = "primary" }: { icon: React.ReactNode; tone?: "primary" | "accent" }) {
  return (
    <span
      className={cn(
        "grid size-8 place-items-center rounded-[9px]",
        tone === "accent" ? "bg-tile-accent text-tile-accent-foreground" : "bg-tile text-tile-foreground",
      )}
    >
      {icon}
    </span>
  );
}

// One lookup per trip per session (StrictMode runs effects twice; revisits remount).
const photoLookups = new Set<string>();
const MISS_KEY = (tripId: string) => `tc-photo-miss:${tripId}`;
const MISS_DAYS = 7;

/** A destination with no usable photo isn't asked about again for a week. */
function recentMiss(tripId: string): boolean {
  try {
    const at = Number(localStorage.getItem(MISS_KEY(tripId)));
    return !!at && Date.now() - at < MISS_DAYS * 86400000;
  } catch {
    return false;
  }
}

function rememberMiss(tripId: string) {
  try {
    localStorage.setItem(MISS_KEY(tripId), String(Date.now()));
  } catch {
    // Storage blocked — worst case we ask again next session.
  }
}
