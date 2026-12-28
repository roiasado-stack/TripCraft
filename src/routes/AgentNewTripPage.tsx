import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, CalendarDays, Check, FileUp, PencilLine, Plus, Trash2, Users, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Button, EmptyState, Field, GroupedList, Input, Segmented } from "@/components/ui";
import { AGENT_BLOCKED_MESSAGE, isAgentBlockedError } from "@/lib/agent-plan";
import { useAgentPlan } from "@/routes/agency/AgencyLayout";
import { cn } from "@/lib/utils";
import { ImportBookings, personKey, type BookingsImportResult } from "@/components/ImportBookings";
import { ImportParticipants } from "@/components/ImportParticipants";
import type { ParsedParticipant } from "@/lib/import-participants";
import type { ParsedItem } from "@/lib/import-itinerary";
import { formatDayHeb, TRIP_TYPES, type TripType } from "@/lib/trip-options";
import { sanitizeAgenda } from "../../supabase/functions/generate/agenda";
import { createImportedTrip, uploadSourceDocs } from "@/lib/create-trip";
import { documentsSource } from "@/lib/agency-import";
import {
  collectSourceDocs,
  countHe,
  defaultTripType,
  joinHebrew,
  travellerToDraft,
  type PartDraft,
  type StayDraft,
  isTripLimitError,
  TRIP_LIMIT_MESSAGE,
} from "@/lib/trip-drafts";
import { AGE_RANGES } from "@/lib/trip-options";
import { normalizePhone } from "@/lib/whatsapp";
import { DateInput } from "@/components/DateInput";

const STEP_LABELS = ["מסמכים", "בדיקה", "שליחה"];
// Labels only: four emoji-prefixed segments don't fit a phone-width row.
const TRIP_TYPE_OPTIONS = TRIP_TYPES.map(({ value, label }) => ({ value, label }));

/**
 * "New trip from documents" (agency beta, phase 2): 1) the documents, through
 * the existing ImportBookings scan; 2) one review screen with the client;
 * 3) /agency/trips/:id/send. The trip is created by createImportedTrip from the
 * documents import source (agency-import.ts), which also records where it came from.
 */
export default function AgentNewTripPage() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const plan = useAgentPlan();
  // ?manual=1 (the board's "new trip, manual" button): straight to the form, no document picker.
  const [params] = useSearchParams();
  const startManual = params.get("manual") === "1";
  const [step, setStep] = useState<0 | 1>(startManual ? 1 : 0);
  const [importOpen, setImportOpen] = useState(!startManual);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [destination, setDestination] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [travellers, setTravellers] = useState<PartDraft[]>([]);
  // Every scan as returned; the bookings come from them through the documents import source.
  const [scans, setScans] = useState<BookingsImportResult[]>([]);
  // The programme found in the documents; the agent can drop whole days before creating.
  const [itinerary, setItinerary] = useState<ParsedItem[]>([]);
  // The trip type follows the travellers until the agent picks one (abada-promises phase 4).
  const [tripTypePick, setTripTypePick] = useState<TripType | null>(null);
  const destinationRef = useRef<HTMLInputElement>(null);
  const tripType = tripTypePick ?? defaultTripType(travellers);

  const phoneInvalid = clientPhone.trim() !== "" && !normalizePhone(clientPhone);
  // A voucher scanned twice counts (and is created) once: dedupeBookings.
  const scanned = documentsSource.toImport({
    scans,
    client: { name: clientName, phone: clientPhone },
    trip: {
      title: title.trim() || `טיול ל${destination.split(",")[0].trim()}`,
      destination: destination.trim(),
      start_date: startDate,
      end_date: endDate,
    },
    travellers,
    itinerary,
  });
  // No document was scanned: the agent typed the trip in, and trip_clients.source says so.
  const imp = scans.length ? scanned : { ...scanned, source: "manual" as const };
  const { flights, stays, transfers } = imp;

  /** Scanned and reviewed bookings → this screen's drafts. A second import adds to the first. */
  const onImported = (r: BookingsImportResult) => {
    const dest = r.destination.trim();
    if (dest && !destination.trim()) setDestination(dest);
    if (r.startDate && !startDate) setStartDate(r.startDate);
    if (r.endDate && !endDate) setEndDate(r.endDate);
    if (dest && !title.trim()) setTitle(`טיול ל${dest.split(",")[0].trim()}`);

    const have = new Set(travellers.map((t) => personKey(t.name)));
    const fresh = r.travellers.filter((t) => !have.has(personKey(t.name)));
    if (fresh.length) setTravellers((prev) => [...prev, ...fresh.map(travellerToDraft)]);
    setScans((prev) => [...prev, r]);
    // A second import adds its programme; a row already listed counts once.
    if (r.itinerary.length) setItinerary((prev) => sanitizeAgenda([...prev, ...r.itinerary]));
    setStep(1);
  };

  const itineraryDays = [...new Set(itinerary.map((i) => i.day_date))];
  const bookingsSummary = joinHebrew(
    [
      flights.length ? countHe(flights.length, "טיסה אחת", "טיסות") : null,
      stays.length ? countHe(stays.length, "מלון אחד", "מלונות") : null,
      transfers.length ? countHe(transfers.length, "הזמנת רכב אחת", "הזמנות רכב") : null,
      itineraryDays.length ? `מסלול ל-${countHe(itineraryDays.length, "יום אחד", "ימים")}` : null,
    ].filter((x): x is string => !!x),
  );

  const create = async () => {
    if (!user) return;
    if (!destination.trim()) {
      toast.error("צריך יעד לטיול");
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      toast.error("תאריך החזרה מוקדם מתאריך היציאה");
      return;
    }
    if (phoneInvalid) {
      toast.error("מספר הטלפון של הלקוח לא תקין");
      return;
    }
    setSaving(true);
    let tripId: string;
    let failedChildren = 0;
    let savedStays: StayDraft[] = [];
    let clientError = false;
    try {
      const res = await createImportedTrip(user.id, imp, { trip_type: tripType, budget_level: "mid" });
      tripId = res.trip.id;
      failedChildren = res.failedChildren;
      savedStays = res.savedStays;
      clientError = res.clientError;
    } catch (e) {
      console.error(e);
      toast.error(
        isTripLimitError(e)
          ? TRIP_LIMIT_MESSAGE
          : isAgentBlockedError(e)
          ? AGENT_BLOCKED_MESSAGE
          : "משהו השתבש ביצירת הטיול. נסו שוב.",
      );
      setSaving(false);
      return;
    }

    // ---- The trip exists from here on: report problems, never offer "create" again. ----
    const failedDocs = await uploadSourceDocs(user.id, tripId, collectSourceDocs(flights, savedStays, transfers));
    toast.success("הטיול נוצר ✈️");
    if (clientError) toast.error("פרטי הלקוח לא נשמרו — אפשר להוסיף אותם במסך השליחה.");
    if (failedChildren) toast.error("חלק מההזמנות או הנוסעים לא נשמרו — כדאי לבדוק בטיול.");
    if (failedDocs)
      toast.error(
        failedDocs === 1
          ? "שמירת אחד מקבצי ההזמנה נכשלה — אפשר להעלות אותו בלשונית \"מסמכים\"."
          : `שמירת ${failedDocs} מקבצי ההזמנה נכשלה — אפשר להעלות אותם בלשונית "מסמכים".`,
      );
    navigate(`/agency/trips/${tripId}/send`, { replace: true });
  };

  /** A people file (Excel / CSV / PDF list / passports) → more travellers; names already listed are skipped. */
  const onPeopleImported = (items: ParsedParticipant[]) => {
    const have = new Set(travellers.map((t) => personKey(t.name)));
    const fresh = items.filter((t) => t.name.trim() && !have.has(personKey(t.name)));
    if (fresh.length) setTravellers((prev) => [...prev, ...fresh.map((t) => travellerToDraft({ ...t, type: null }))]);
    toast.success(fresh.length ? `נוספו ${countHe(fresh.length, "נוסע אחד", "נוסעים")}` : "כל הנוסעים כבר ברשימה");
  };

  const removeItineraryDay = (day: string) => setItinerary((prev) => prev.filter((i) => i.day_date !== day));

  const renameTraveller = (i: number, name: string) =>
    setTravellers((prev) => prev.map((t, idx) => (idx === i ? { ...t, name } : t)));
  const removeTraveller = (i: number) => setTravellers((prev) => prev.filter((_, idx) => idx !== i));
  const addTraveller = () =>
    setTravellers((prev) => [...prev, { name: "", ageMode: "age", age: "", age_range: AGE_RANGES[5], preferences: [] }]);

  // The notice above this screen (AgencyLayout) says why and what to do.
  if (plan?.blocked)
    return (
      <div className="mx-auto max-w-lg px-4 pt-8">
        <EmptyState emoji="🔒" title="אי אפשר ליצור טיול חדש" action={<Button onClick={() => navigate("/agency")}>לטיולים</Button>} />
      </div>
    );

  const fieldRow = "flex min-h-12 items-center gap-3 px-4";
  const fieldInput = "type-body min-w-0 flex-1 bg-transparent py-3 outline-none placeholder:text-muted-foreground";

  return (
    <div className="mx-auto max-w-lg px-4 pb-32 pt-4 lg:max-w-2xl lg:px-8 lg:pt-8">
      {/* top bar */}
      <div className="mb-4 flex items-center justify-between">
        <button
          onClick={() => (step === 1 && !startManual ? setStep(0) : navigate("/agency"))}
          className="-ms-2 grid size-11 place-items-center rounded-full text-primary transition-colors active:bg-muted/70"
          aria-label="חזרה"
        >
          <ArrowRight className="size-6" />
        </button>
        <span className="type-footnote font-semibold text-muted-foreground">
          שלב {step + 1} מתוך {STEP_LABELS.length}
        </span>
        <button
          onClick={() => navigate("/agency")}
          className="-me-2 grid size-11 place-items-center rounded-full text-muted-foreground transition-colors active:bg-muted/70"
          aria-label="ביטול"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="mb-6 flex gap-1.5">
        {STEP_LABELS.map((s, i) => (
          <div key={s} className="flex-1">
            <div className={`h-1 rounded-full transition-colors ${i <= step ? "bg-primary" : "bg-muted"}`} />
            <div
              className={`type-footnote mt-1 min-w-0 truncate text-center ${i === step ? "font-semibold text-primary" : "text-muted-foreground"}`}
            >
              {s}
            </div>
          </div>
        ))}
      </div>

      {step === 0 ? (
        <div className="flex flex-col gap-5">
          <div>
            <h1 className="type-large-title">טיול חדש מהמסמכים</h1>
            <p className="type-body mt-1 text-muted-foreground">
              כרטיסי טיסה, אישור מלון, השכרת רכב — PDF או צילום. נזהה יעד, תאריכים ונוסעים, ותבדקו לפני שהטיול נוצר.
            </p>
          </div>
          <Button size="lg" className="w-full" onClick={() => setImportOpen(true)}>
            <FileUp className="size-5" />
            {flights.length + stays.length + transfers.length ? "הוספת מסמכים" : "בחירת מסמכים"}
          </Button>
          {flights.length + stays.length + transfers.length > 0 ? (
            <Button variant="soft" size="lg" className="w-full" onClick={() => setStep(1)}>
              המשך לבדיקה ({bookingsSummary})
            </Button>
          ) : (
            <Button variant="outline" size="lg" className="w-full" onClick={() => setStep(1)}>
              <PencilLine className="size-5" />
              בלי מסמכים — מילוי ידני
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div>
            <h1 className="type-large-title">{scans.length ? "בדיקה אחרונה" : "פרטי הטיול"}</h1>
            {bookingsSummary && <p className="type-body mt-1 text-muted-foreground">זוהו {bookingsSummary}.</p>}
          </div>

          <GroupedList title="הלקוח">
            <label className={fieldRow}>
              <span className="type-body w-20 shrink-0">שם</span>
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="לדוגמה: משפחת כהן"
                maxLength={120}
                className={fieldInput}
              />
            </label>
            <label className={fieldRow}>
              <span className="type-body w-20 shrink-0">טלפון</span>
              <input
                type="tel"
                dir="ltr"
                inputMode="tel"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="050-1234567"
                maxLength={40}
                className={`${fieldInput} text-end`}
                aria-invalid={phoneInvalid}
              />
            </label>
          </GroupedList>
          <p className={`type-footnote -mt-4 px-4 ${phoneInvalid ? "text-destructive" : "text-muted-foreground"}`}>
            {phoneInvalid ? "המספר לא נראה תקין. לדוגמה: 050-1234567" : "רק אתם רואים את פרטי הלקוח — לא הנוסעים ולא דף הטיול."}
          </p>

          <section className="flex flex-col gap-3">
            <Field label="שם הטיול">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="טיול לרומא" />
            </Field>
            <Field label="יעד" hint={destination.trim() || !scans.length ? undefined : "לא זוהה יעד מהמסמכים — צריך למלא."}>
              <Input
                ref={destinationRef}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="לדוגמה: רומא, איטליה"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="יציאה">
                <DateInput label="יציאה" value={startDate} onChange={setStartDate} />
              </Field>
              <Field label="חזרה">
                <DateInput label="חזרה" value={endDate} min={startDate || undefined} onChange={setEndDate} />
              </Field>
            </div>
          </section>

          <GroupedList title={travellers.length ? `נוסעים (${travellers.length})` : "נוסעים"}>
            {travellers.map((t, i) => (
              <div key={i} className="flex min-h-12 items-center gap-2 ps-4 pe-1">
                <input
                  value={t.name}
                  onChange={(e) => renameTraveller(i, e.target.value)}
                  placeholder="שם הנוסע"
                  dir="auto"
                  aria-label="שם הנוסע"
                  className={fieldInput}
                />
                <button
                  type="button"
                  onClick={() => removeTraveller(i)}
                  className="grid size-11 shrink-0 place-items-center rounded-full text-destructive transition-colors active:bg-muted/70"
                  aria-label={`הסרת ${t.name || "הנוסע"}`}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={addTraveller}
              className="type-body flex min-h-12 w-full items-center gap-3 px-4 text-start text-primary transition-colors active:bg-muted/70"
            >
              <Plus className="size-5" />
              הוספת נוסע
            </button>
            <button
              type="button"
              onClick={() => setPeopleOpen(true)}
              className="type-body flex min-h-12 w-full items-center gap-3 px-4 text-start text-primary transition-colors active:bg-muted/70"
            >
              <Users className="size-5" />
              ייבוא נוסעים מקובץ (Excel / PDF)
            </button>
          </GroupedList>

          <Field
            label="סוג הטיול"
            hint={tripTypePick ? undefined : "נבחר לפי הנוסעים — אפשר לשנות. ה-AI מתאים את ההמלצות לסוג הטיול."}
          >
            <Segmented options={TRIP_TYPE_OPTIONS} value={tripType} onChange={setTripTypePick} />
          </Field>

          {itineraryDays.length > 0 && (
            <div className="flex flex-col gap-2">
              <GroupedList title={`מסלול יומי (${itinerary.length} פעילויות)`}>
                {itineraryDays.map((day) => {
                  const rows = itinerary.filter((i) => i.day_date === day);
                  return (
                    <div key={day} className="flex min-h-12 items-center gap-3 ps-4 pe-1">
                      <CalendarDays className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0 flex-1 py-2">
                        <div className="type-body font-semibold">{formatDayHeb(day)}</div>
                        <div className="type-footnote truncate text-muted-foreground [unicode-bidi:plaintext]">
                          {rows.length} · {rows.map((r) => r.title).join(" · ")}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeItineraryDay(day)}
                        className="grid size-11 shrink-0 place-items-center rounded-full text-destructive transition-colors active:bg-muted/70"
                        aria-label={`הסרת ${formatDayHeb(day)} מהמסלול`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  );
                })}
              </GroupedList>
              <p className="type-footnote px-4 text-muted-foreground">
                המסלול נשמר בטיול, ואפשר לערוך כל פעילות אחרי היצירה בלשונית "מסלול".
              </p>
            </div>
          )}
        </div>
      )}

      <ImportParticipants open={peopleOpen} onClose={() => setPeopleOpen(false)} onConfirm={onPeopleImported} />
      <ImportBookings
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onConfirm={onImported}
        onManual={() => setStep(1)}
        context="agent"
      />

      {step === 1 && (
        <div className="material safe-bottom fixed inset-x-0 bottom-0 z-40 border-t lg:start-64 border-separator px-4 py-3">
          <div className="mx-auto flex max-w-lg flex-col gap-2 lg:max-w-2xl lg:px-4">
            {/* The only thing that blocks "create" up front: say it, and take her to the field. */}
            {!destination.trim() && (
              <button
                type="button"
                onClick={() => destinationRef.current?.focus()}
                className="type-footnote min-h-11 text-center font-semibold text-destructive"
              >
                חסר יעד. מלאו את שדה „יעד" כדי ליצור את הטיול.
              </button>
            )}
            <Button
              size="lg"
              // Missing destination: a plain grey "not yet" look instead of the accent at half opacity,
              // which read as a pale amber button rather than a disabled one. ghost has no shadow-pop.
              variant={destination.trim() ? "accent" : "ghost"}
              className={cn("w-full", !destination.trim() && "bg-muted text-muted-foreground disabled:opacity-100")}
              loading={saving} disabled={!destination.trim()} onClick={create}>
              <Check className="size-5" />
              יצירת הטיול
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
