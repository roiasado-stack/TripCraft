import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Clock, FilePlus, Loader2, PencilLine, Sparkles, Trash2, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { mapInvokeError, scanErrorMessage } from "@/lib/ai";
import { readScanFile, UNSUPPORTED_FILE } from "@/lib/scan-file";
import { useToast } from "@/hooks/use-toast";
import { Badge, Button, Card, Field, Input, Modal } from "@/components/ui";
import { cn } from "@/lib/utils";
import { AGE_RANGES, prefLabel } from "@/lib/trip-options";
import type { ParsedParticipant } from "@/lib/import-participants";
import { scanSummary, scannedRecords, type ScannedRecord } from "@/lib/voucher-scan";
import type { ParsedItem } from "@/lib/import-itinerary";
import { sanitizeAgenda } from "../../supabase/functions/generate/agenda";
import {
  blankCar,
  blankFlight,
  blankHotel,
  type VoucherCarData,
  type VoucherData,
  type VoucherDocType,
  type VoucherFlightData,
  type VoucherHotelData,
} from "@/components/ImportVoucher";
import { DateInput } from "@/components/DateInput";
import { ageOn } from "@/lib/trip-dates";
import { withoutBirthDate } from "@/lib/trip-draft-store";

// An agency trip easily has 10+ files (each traveller's own tickets, domestic
// flights, one voucher per hotel). 8 cut real trips short (2026-11-15). Scans
// still run CONCURRENCY at a time, and each one is capped and logged server-side.
const MAX_FILES = 20;
const CONCURRENCY = 3;

export type PassengerType = "adult" | "child" | "infant";

/** One traveller as the `voucher` extraction returns it (already sanitized server-side). */
export type ScannedPassenger = {
  name: string;
  type: PassengerType | null;
  birth_date: string | null;
  /** Only on a restored scan (trip-draft-store): the age, kept instead of the birth date. */
  age?: number | null;
  preferences: string[];
};

/** One reviewed booking. A flight file with several segments yields several
 *  bookings that share the SAME `sourceFile` object — consumers must upload
 *  each distinct File once (WizardPage.afterCreate de-duplicates by identity),
 *  never once per booking. */
export type ImportedBooking = { docType: VoucherDocType; data: VoucherData; sourceFile: File | null };
/** Same shape the passport scan hands the wizard, plus the detected passenger type. */
export type BookingTraveller = ParsedParticipant & { type: PassengerType | null };
export type BookingsImportResult = {
  destination: string;
  startDate: string;
  endDate: string;
  travellers: BookingTraveller[];
  bookings: ImportedBooking[];
  /** The day-by-day programme printed in the scanned files (empty when none). */
  itinerary: ParsedItem[];
};

type ScanStatus = "pending" | "scanning" | "done" | "unknown" | "unsupported" | "error";
type ScannedBooking = {
  /** Stable per card: `${scanItemId}-${index}`. */
  key: string;
  docType: VoucherDocType;
  data: VoucherData;
  /** Removed by the user in the review view — kept so keys stay stable. */
  removed: boolean;
};
export type ScanItem = {
  id: number;
  /** null on a restored scan: files are not kept on the device. */
  file: File | null;
  status: ScanStatus;
  /** One per flight segment for a flight file; exactly one for hotel/car. */
  bookings: ScannedBooking[];
  destination: string | null;
  passengers: ScannedPassenger[];
  /** The programme printed in this file (a tour programme next to the bookings). */
  itinerary: ParsedItem[];
};

const liveBookings = (it: ScanItem) => it.bookings.filter((b) => !b.removed);
export type TravellerDraft = {
  /** Normalized name, fixed at first sight — used for de-duplication only. */
  key: string;
  name: string;
  type: PassengerType | null;
  birth_date: string | null;
  /** As in ScannedPassenger. */
  age?: number | null;
  preferences: string[];
};
/** The scan and its review before they are confirmed, so the wizard can keep them. */
export type ScanSnapshot = {
  view: "scan" | "review";
  items: ScanItem[];
  destination: string;
  startDate: string;
  endDate: string;
  touched: { destination: boolean; dates: boolean };
  travellers: TravellerDraft[];
  dismissed: string[];
  merged: number[];
};

/** A traveller's age: from the printed birth date, or as restored without one. */
const travellerAge = (t: TravellerDraft, onDate: string): number | null =>
  t.birth_date ? ageOn(t.birth_date, onDate) : (t.age ?? null);

/**
 * Case-, whitespace-, punctuation-, diacritic- and word-order-insensitive key
 * for a person's name, so "Roi Cohen" on the flight and "COHEN ROI" on the
 * hotel collapse into one traveller. Strips Latin combining marks and Hebrew
 * niqqud/cantillation. Exported so the wizard can skip travellers it already has.
 */
export function personKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-֑ͯ-ׇ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");
}

const TYPE_LABEL: Record<PassengerType, string> = { adult: "מבוגר", child: "ילד", infant: "תינוק" };
const DOC_EMOJI: Record<VoucherDocType, string> = { flight: "✈️", hotel: "🏨", car: "🚗" };

/** Date-part (YYYY-MM-DD) of a server date/datetime. The `voucher` extraction
 *  returns wall-clock values without an offset, so slicing is exact. */
function datePart(s: string | null | undefined): string | null {
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}
/** "YYYY-MM-DD[THH:MM…]" → "DD/MM[ HH:MM]" without any timezone conversion. */
function shortDate(s: string | null | undefined): string | null {
  const d = datePart(s);
  if (!d || !s) return null;
  const dm = `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const time = s.match(/T(\d{2}:\d{2})/)?.[1];
  return time ? `${dm} ${time}` : dm;
}

function bookingDates(b: { docType: VoucherDocType; data: VoucherData }): string[] {
  const raw =
    b.docType === "flight"
      ? [(b.data as VoucherFlightData).depart_at, (b.data as VoucherFlightData).arrive_at]
      : b.docType === "hotel"
        ? [(b.data as VoucherHotelData).check_in, (b.data as VoucherHotelData).check_out]
        : [(b.data as VoucherCarData).pickup_at, (b.data as VoucherCarData).return_at];
  return raw.map(datePart).filter((d): d is string => !!d);
}

/** Start = earliest date across all bookings (every flight segment included,
 *  so a return flight sets the end date), end = latest. */
function pickDates(items: ScanItem[]): { start: string; end: string } {
  let all = items.flatMap((i) => liveBookings(i).flatMap(bookingDates)).sort();
  // A file with only a programme (no bookings) still dates the trip.
  if (!all.length) all = items.flatMap((i) => i.itinerary.map((x) => x.day_date)).sort();
  return { start: all[0] ?? "", end: all[all.length - 1] ?? "" };
}

/** Most common non-null destination; on a tie, one backed by a hotel beats a
 *  car booking, which beats a flight (the hotel's city is the most direct signal). */
function pickDestination(items: ScanItem[]): string {
  const priority: Record<VoucherDocType, number> = { hotel: 2, car: 1, flight: 0 };
  const tally = new Map<string, { count: number; pri: number }>();
  for (const it of items) {
    // A file may mix types (a combined quote): rank it by its strongest booking.
    const live = liveBookings(it);
    if (!it.destination || !live.length) continue;
    const pri = Math.max(...live.map((b) => priority[b.docType]));
    const cur = tally.get(it.destination) ?? { count: 0, pri: -1 };
    tally.set(it.destination, { count: cur.count + 1, pri: Math.max(cur.pri, pri) });
  }
  const best = [...tally.entries()].sort((a, b) => b[1].count - a[1].count || b[1].pri - a[1].pri)[0];
  return best?.[0] ?? "";
}

function mergeTravellers(prev: TravellerDraft[], incoming: ScannedPassenger[], dismissed: Set<string>): TravellerDraft[] {
  const out = prev.map((t) => ({ ...t, preferences: [...t.preferences] }));
  for (const p of incoming) {
    const key = personKey(p.name);
    if (!key || dismissed.has(key)) continue;
    const existing = out.find((t) => t.key === key);
    if (existing) {
      if (!existing.type && p.type) existing.type = p.type;
      if (!existing.birth_date && p.birth_date) existing.birth_date = p.birth_date;
      if (existing.age == null && p.age != null) existing.age = p.age;
      existing.preferences = [...new Set([...existing.preferences, ...p.preferences])];
    } else {
      out.push({
        key,
        name: p.name,
        type: p.type,
        birth_date: p.birth_date,
        age: p.age,
        preferences: [...new Set(p.preferences)],
      });
    }
  }
  return out;
}

/** Client-side guard over the (already server-sanitized) passengers array. */
function readPassengers(raw: unknown): ScannedPassenger[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => {
      const p = (r ?? {}) as Record<string, unknown>;
      const name = typeof p.name === "string" ? p.name.trim() : "";
      if (!name) return null;
      const type = p.type === "adult" || p.type === "child" || p.type === "infant" ? p.type : null;
      const birth_date =
        typeof p.birth_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.birth_date) ? p.birth_date : null;
      const preferences = Array.isArray(p.preferences)
        ? p.preferences.filter((x): x is string => typeof x === "string")
        : [];
      return { name, type, birth_date, preferences };
    })
    .filter((p): p is ScannedPassenger => p !== null);
}

function BookingSummary({ booking }: { booking: { docType: VoucherDocType; data: VoucherData } }) {
  let title: string;
  let meta: (string | null)[];
  if (booking.docType === "flight") {
    const d = booking.data as VoucherFlightData;
    title = [d.airline, d.flight_number].filter(Boolean).join(" ") || "טיסה";
    meta = [
      d.direction === "inbound" ? "חזור" : "הלוך",
      d.from_airport && d.to_airport ? `${d.from_airport}→${d.to_airport}` : d.from_airport || d.to_airport,
      shortDate(d.depart_at),
    ];
  } else if (booking.docType === "hotel") {
    const d = booking.data as VoucherHotelData;
    title = d.hotel_name.trim() || "מלון (ללא שם — להשלים בשלב הלוגיסטיקה)";
    const range = [shortDate(d.check_in), shortDate(d.check_out)].filter(Boolean).join(" – ");
    meta = [range || null];
  } else {
    const d = booking.data as VoucherCarData;
    title = d.provider || "רכב / העברה";
    meta = [d.pickup_location, shortDate(d.pickup_at)];
  }
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-semibold">{title}</div>
      <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        {meta.filter(Boolean).map((m, i) => (
          <span key={i}>{i > 0 ? `· ${m}` : m}</span>
        ))}
      </div>
    </div>
  );
}

export function ImportBookings({
  open,
  onClose,
  onConfirm,
  context = "wizard",
  onManual,
  initialScan = null,
  onScanChange,
}: {
  open: boolean;
  onClose: () => void;
  /** Where the result goes next, for the hints only: the wizard's later steps, or the agent's review screen. */
  context?: "wizard" | "agent";
  /** Receives the reviewed trip basics, travellers and bookings (with their
   *  original files). Nothing is written by this component — the caller stages it. */
  onConfirm: (result: BookingsImportResult) => void;
  /** The way out when no file was recognised: close the scan and fill the trip in by hand. */
  onManual?: () => void;
  /** A scan kept from an earlier visit, read once on mount. */
  initialScan?: ScanSnapshot | null;
  /** Reports the unconfirmed scan as it changes (null when there is none). With it, closing the
   *  modal keeps the results; without it (the agent flow), closing clears them. */
  onScanChange?: (scan: ScanSnapshot | null) => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(Math.max(0, ...(initialScan?.items.map((i) => i.id) ?? [])) + 1);
  // Bumped on reset so a scan still in flight from a closed session can't
  // flip the `scanning` flag of a new one.
  const session = useRef(0);

  const [view, setView] = useState<"scan" | "review">(initialScan?.view ?? "scan");
  const [items, setItems] = useState<ScanItem[]>(initialScan?.items ?? []);
  const [scanning, setScanning] = useState(false);
  // Files from the last pick that didn't fit under MAX_FILES. Shown in the
  // modal until the next pick: a toast vanished before anyone read it.
  const [overLimit, setOverLimit] = useState<string[]>([]);

  // review state
  const [destination, setDestination] = useState(initialScan?.destination ?? "");
  const [startDate, setStartDate] = useState(initialScan?.startDate ?? "");
  const [endDate, setEndDate] = useState(initialScan?.endDate ?? "");
  const [touched, setTouched] = useState(initialScan?.touched ?? { destination: false, dates: false });
  const [travellers, setTravellers] = useState<TravellerDraft[]>(initialScan?.travellers ?? []);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set(initialScan?.dismissed));
  const [merged, setMerged] = useState<Set<number>>(new Set(initialScan?.merged));

  // Leaving the screen ends the session too: no "scanned" toast for results nobody will see.
  useEffect(
    () => () => {
      session.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!onScanChange) return;
    const done = items.filter((i) => i.status === "done");
    if (!done.length) {
      onScanChange(null);
      return;
    }
    // Birth dates stay in this component's memory: only the age goes out.
    const scanStart = startDate || pickDates(done).start;
    onScanChange({
      view,
      items: done.map((i) => ({ ...i, passengers: i.passengers.map((p) => withoutBirthDate(p, scanStart)) })),
      destination: destination || pickDestination(done),
      startDate,
      endDate,
      touched,
      travellers: travellers.map((t) => withoutBirthDate(t, scanStart)),
      dismissed: [...dismissed],
      merged: [...merged],
    });
  }, [onScanChange, view, items, destination, startDate, endDate, touched, travellers, dismissed, merged]);

  const reset = () => {
    session.current += 1;
    setView("scan");
    setItems([]);
    setOverLimit([]);
    setScanning(false);
    setDestination("");
    setStartDate("");
    setEndDate("");
    setTouched({ destination: false, dates: false });
    setTravellers([]);
    setDismissed(new Set());
    setMerged(new Set());
  };
  const finish = () => {
    reset();
    onClose();
  };
  /** Every scan costs an AI call: where the caller keeps the scan, closing by accident doesn't lose it. */
  const close = () => {
    if (onScanChange && (scanning || items.some((i) => i.status === "done"))) {
      if (scanning) toast.error("הסריקה עדיין רצה. כדאי להישאר במסך הזה עד שתסתיים.");
      onClose();
    } else finish();
  };

  const patchItem = (id: number, patch: Partial<ScanItem>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  /** One file = one `voucher` call = one document, which may hold several
   *  bookings of any types (flight segments, hotels, cars). Never throws. */
  const scanOne = async (item: ScanItem & { file: File }): Promise<{ recognized: boolean; error?: string }> => {
    patchItem(item.id, { status: "scanning" });
    try {
      const image = await readScanFile(item.file);
      const { data, error } = await supabase.functions.invoke("generate", {
        body: { kind: "voucher", images: [image] },
      });
      if (error) {
        const code = await mapInvokeError(error);
        patchItem(item.id, { status: code === UNSUPPORTED_FILE ? "unsupported" : "error" });
        return { recognized: false, error: code };
      }
      const res = data as { destination?: unknown; passengers?: unknown; itinerary?: unknown } | null;
      const records = scannedRecords(data);
      const itinerary = sanitizeAgenda(res?.itinerary);
      if (!res || (!records.length && !itinerary.length)) {
        patchItem(item.id, { status: "unknown" });
        return { recognized: false };
      }
      const fill = (r: ScannedRecord): VoucherData =>
        r.docType === "flight"
          ? { ...blankFlight, ...(r.data as Partial<VoucherFlightData>) }
          : r.docType === "hotel"
            ? { ...blankHotel, ...(r.data as Partial<VoucherHotelData>) }
            : { ...blankCar, ...(r.data as Partial<VoucherCarData>) };
      patchItem(item.id, {
        status: "done",
        bookings: records.map((r, i) => ({ key: `${item.id}-${i}`, docType: r.docType, data: fill(r), removed: false })),
        destination: typeof res.destination === "string" && res.destination.trim() ? res.destination.trim() : null,
        passengers: readPassengers(res.passengers),
        itinerary,
      });
      return { recognized: true };
    } catch (err) {
      const unsupported = err instanceof Error && err.message === UNSUPPORTED_FILE;
      patchItem(item.id, { status: unsupported ? "unsupported" : "error" });
      return { recognized: false, error: unsupported ? UNSUPPORTED_FILE : "unknown" };
    }
  };

  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files ?? [])];
    if (fileRef.current) fileRef.current.value = "";
    if (!picked.length) return;
    const room = Math.max(MAX_FILES - items.length, 0);
    setOverLimit(picked.slice(room).map((f) => f.name));
    if (room === 0) return;
    const batch: (ScanItem & { file: File })[] = picked.slice(0, room).map((file) => ({
      id: nextId.current++,
      file,
      status: "pending",
      bookings: [],
      destination: null,
      passengers: [],
      itinerary: [],
    }));
    setItems((prev) => [...prev, ...batch]);

    const mySession = session.current;
    setScanning(true);
    const results: { recognized: boolean; error?: string }[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < batch.length) {
        const item = batch[cursor++];
        results.push(await scanOne(item));
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
    if (mySession !== session.current) return; // modal closed meanwhile
    setScanning(false);

    const recognized = results.filter((r) => r.recognized).length;
    const errors = results.map((r) => r.error).filter(Boolean);
    // An AI problem first: an unsupported file is also explained on its own row.
    const aiError =
      errors.find((e) => e !== UNSUPPORTED_FILE && scanErrorMessage(e, "") !== "") ??
      errors.find((e) => e === UNSUPPORTED_FILE);
    if (aiError) {
      toast.error(scanErrorMessage(aiError, ""));
    } else if (recognized === 0) {
      toast.error(
        onManual
          ? "לא זוהו הזמנות בקבצים שנבחרו. אפשר לנסות קובץ אחר או למלא ידנית."
          : "לא זוהו הזמנות בקבצים שנבחרו — נסה קבצים ברורים יותר.",
      );
    } else if (recognized < batch.length) {
      toast.success(`זוהו ${recognized} מתוך ${batch.length} קבצים 🧾`);
    } else {
      toast.success(recognized === 1 ? "ההזמנה זוהתה 🧾" : `זוהו ${recognized} הזמנות 🧾`);
    }
  };

  /** Scanned files that still have at least one booking the user kept. */
  const recognizedItems = (list: ScanItem[]) =>
    list.filter((i) => i.status === "done" && (liveBookings(i).length > 0 || i.itinerary.length > 0));
  const active = recognizedItems(items);
  /** Every kept booking (card), each paired with the scanned file it came from. */
  const activeBookings = active.flatMap((it) => liveBookings(it).map((b) => ({ item: it, booking: b })));
  /** The programme across all kept files, one row per activity (a repeat across files counts once). */
  const activeItinerary = sanitizeAgenda(active.flatMap((it) => it.itinerary));
  const itineraryDays = new Set(activeItinerary.map((i) => i.day_date)).size;

  /** Re-derives whatever the user hasn't edited yet from the current bookings. */
  const refreshBasics = (list: ScanItem[]) => {
    const rec = recognizedItems(list);
    if (!touched.destination) setDestination(pickDestination(rec));
    if (!touched.dates) {
      const { start, end } = pickDates(rec);
      setStartDate(start);
      setEndDate(end);
    }
  };

  const enterReview = () => {
    refreshBasics(items);
    // Only merge passengers from bookings not merged before, so edits and
    // removals made on an earlier visit to the review survive "add more files".
    const fresh = active.filter((i) => !merged.has(i.id));
    setTravellers((prev) => mergeTravellers(prev, fresh.flatMap((i) => i.passengers), dismissed));
    setMerged((prev) => new Set([...prev, ...fresh.map((i) => i.id)]));
    setView("review");
  };

  const removeBooking = (key: string) => {
    const next = items.map((it) => ({
      ...it,
      bookings: it.bookings.map((b) => (b.key === key ? { ...b, removed: true } : b)),
    }));
    setItems(next);
    refreshBasics(next);
  };
  const removeScanItem = (id: number) => setItems((prev) => prev.filter((it) => it.id !== id));

  const renameTraveller = (key: string, name: string) =>
    setTravellers((prev) => prev.map((t) => (t.key === key ? { ...t, name } : t)));
  const removeTraveller = (key: string) => {
    setTravellers((prev) => prev.filter((t) => t.key !== key));
    setDismissed((prev) => new Set([...prev, key]));
  };

  const confirm = () => {
    if (!activeBookings.length && !activeItinerary.length) return;
    if (startDate && endDate && endDate < startDate) {
      toast.error("תאריך החזרה מוקדם מתאריך היציאה");
      return;
    }
    const out: BookingTraveller[] = travellers
      .filter((t) => t.name.trim())
      .map((t) => {
        // Exact age only from a printed birth date; an infant marker alone is
        // enough for the 0-3 range. Adults/children without a birth date stay
        // unset — a child (2-11) spans several ranges, so any pick would be a guess.
        const age = travellerAge(t, startDate);
        return {
          name: t.name.trim(),
          age,
          age_range: age == null && t.type === "infant" ? AGE_RANGES[0] : null,
          preferences: t.preferences,
          type: t.type,
        };
      });
    onConfirm({
      destination: destination.trim(),
      startDate,
      endDate,
      travellers: out,
      // Every kept segment of a file carries that file's one File object, so
      // removing any card (even the first segment) never loses the original;
      // it's dropped only when all of that file's cards are removed.
      bookings: activeBookings.map(({ item, booking }) => ({
        docType: booking.docType,
        data: booking.data,
        sourceFile: item.file,
      })),
      itinerary: activeItinerary,
    });
    finish();
  };

  const statusLine = (it: ScanItem) => {
    switch (it.status) {
      case "pending":
        return { icon: <Clock className="size-4 text-muted-foreground" />, text: "ממתין…", tone: "text-muted-foreground" };
      case "scanning":
        return { icon: <Loader2 className="size-4 animate-spin text-primary" />, text: "סורק…", tone: "text-primary" };
      case "done": {
        const types = it.bookings.map((b) => b.docType);
        if (!types.length)
          return { icon: <span className="text-base leading-none">🗓️</span>, text: `זוהה: מסלול יומי (${it.itinerary.length} פעילויות)`, tone: "text-primary" };
        const mixed = types.some((t) => t !== types[0]);
        return {
          icon: <span className="text-base leading-none">{mixed ? "🧾" : DOC_EMOJI[types[0] ?? "flight"]}</span>,
          text: it.itinerary.length ? `${scanSummary(types)} + מסלול יומי` : scanSummary(types),
          tone: "text-primary",
        };
      }
      case "unknown":
        return { icon: <AlertTriangle className="size-4 text-destructive" />, text: "לא זוהה — ידולג", tone: "text-destructive" };
      case "unsupported":
        return { icon: <AlertTriangle className="size-4 text-destructive" />, text: "אי אפשר לקרוא. שמרו כ-PDF והעלו שוב", tone: "text-destructive" };
      default:
        return { icon: <AlertTriangle className="size-4 text-destructive" />, text: "הסריקה נכשלה — ידולג", tone: "text-destructive" };
    }
  };

  const skipped = items.filter((i) => i.status === "unknown" || i.status === "error" || i.status === "unsupported").length;

  return (
    <Modal open={open} onClose={close} title={view === "scan" ? "יצירת טיול מהזמנות" : "בדיקה לפני מילוי"}>
      {view === "scan" ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            בחר את אישורי ההזמנה שלך — כרטיסי טיסה, אישור מלון, השכרת רכב. נזהה יעד, תאריכים, נוסעים ופרטי
            הזמנה, ותוכל לבדוק הכל לפני שנמלא את הטיול.
          </p>

          <Button
            size="lg"
            variant={items.length ? "outline" : "primary"}
            loading={scanning}
            disabled={items.length >= MAX_FILES}
            onClick={() => fileRef.current?.click()}
          >
            {items.length ? <FilePlus className="size-5" /> : <Sparkles className="size-5" />}
            {items.length ? "הוספת קבצים" : "בחירת קבצים"}
          </Button>
          {/* No `capture` attribute: see DocumentsTab.tsx for why. */}
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={onFiles} />
          <p className="-mt-1 text-center text-xs text-muted-foreground">
            כל קובץ הוא הזמנה אחת (PDF של כמה עמודים — עדיין הזמנה אחת). עד {MAX_FILES} קבצים. דורש הפעלת AI.
          </p>

          {overLimit.length > 0 && (
            <div role="alert" className="flex gap-2 rounded-2xl bg-destructive/10 p-3 text-xs text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                אפשר לסרוק עד {MAX_FILES} קבצים, ולכן{" "}
                {overLimit.length === 1 ? "הקובץ הזה לא נסרק" : `${overLimit.length} הקבצים האלה לא נסרקו`}:{" "}
                <bdi dir="auto">{overLimit.join(", ")}</bdi>. אפשר להסיר קבצים מהרשימה ולהוסיף אותם, או לסרוק אותם
                אחר כך מתוך הטיול: מסמכים ← סריקת שובר הזמנה.
              </span>
            </div>
          )}

          {items.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {items.map((it) => {
                const s = statusLine(it);
                const removed = it.bookings.length > 0 && liveBookings(it).length === 0;
                return (
                  <div
                    key={it.id}
                    className={cn("flex items-center gap-2 rounded-2xl border border-border p-2.5", removed && "opacity-50")}
                  >
                    <div className="grid size-7 shrink-0 place-items-center">{s.icon}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold" dir="auto">
                        {it.file?.name ?? `מסמך ${it.id} מהפעם הקודמת`}
                      </div>
                      <div className={cn("text-xs font-medium", s.tone)}>{removed ? "הוסר" : s.text}</div>
                    </div>
                    {it.status !== "pending" && it.status !== "scanning" && (
                      <button
                        onClick={() => removeScanItem(it.id)}
                        className="grid size-8 shrink-0 place-items-center rounded-xl text-muted-foreground"
                        aria-label="הסרה"
                      >
                        <X className="size-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Nothing recognised: say why it may happen, and offer the manual path instead of a dead end. */}
          {onManual && !scanning && skipped > 0 && active.length === 0 && (
            <div role="alert" className="flex flex-col gap-3 rounded-2xl bg-muted/60 p-3">
              <p className="text-sm">
                {items.some((i) => i.status === "unknown")
                  ? `${skipped === 1 ? "לא זיהינו הזמנה בקובץ." : "לא זיהינו הזמנות בקבצים."} זה קורה בצילום מטושטש או חתוך, בקובץ מוגן בסיסמה, או במסמך שאינו טיסה, מלון או רכב.`
                  : items.some((i) => i.status === "error")
                    ? "הסריקה לא הצליחה."
                    : `${skipped === 1 ? "הקובץ" : "הקבצים"} בפורמט שאי אפשר לקרוא (למשל Word, RTF או HEIC). כדאי לשמור כ-PDF או לצלם מסך, ולהעלות שוב.`}{" "}
                אפשר לנסות קובץ אחר, או למלא את פרטי הטיול ידנית ולצרף את הקבצים אחר כך במסמכי הטיול.
              </p>
              <Button
                size="lg"
                variant="primary"
                onClick={() => {
                  close();
                  onManual();
                }}
              >
                <PencilLine className="size-5" />
                מילוי ידני
              </Button>
            </div>
          )}

          {!scanning && active.length > 0 && (
            <Button size="lg" variant="accent" onClick={enterReview}>
              המשך לבדיקה ({active.length} {active.length === 1 ? "הזמנה" : "הזמנות"})
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl bg-primary-soft p-3 text-sm font-semibold text-secondary-foreground">
            {context === "agent"
              ? "זה מה שזיהינו. אפשר לתקן — שום דבר לא נשמר עד שתלחצו \"יצירת הטיול\" במסך הבא."
              : "זה מה שזיהינו. אפשר לתקן. הטיול ייווצר רק כשתלחץ \"יצירת הטיול\" באשף."}
          </div>
          {skipped > 0 && (
            <div className="flex gap-2 rounded-2xl bg-destructive/10 p-3 text-xs text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                {skipped === 1 ? "קובץ אחד לא זוהה ודולג." : `${skipped} קבצים לא זוהו ודולגו.`}
              </span>
            </div>
          )}

          {/* Trip basics */}
          <section className="flex flex-col gap-3">
            <h3 className="font-bold">פרטי הטיול</h3>
            <Field label="יעד" hint={destination ? undefined : "לא זוהה יעד מההזמנות — כדאי למלא."}>
              <Input
                value={destination}
                onChange={(e) => {
                  setDestination(e.target.value);
                  setTouched((t) => ({ ...t, destination: true }));
                }}
                placeholder="לדוגמה: רומא, איטליה"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="יציאה">
                <DateInput
                  label="יציאה"
                  value={startDate}
                  onChange={(value) => {
                    setStartDate(value);
                    setTouched((t) => ({ ...t, dates: true }));
                  }}
                />
              </Field>
              <Field label="חזרה">
                <DateInput
                  label="חזרה"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(value) => {
                    setEndDate(value);
                    setTouched((t) => ({ ...t, dates: true }));
                  }}
                />
              </Field>
            </div>
          </section>

          {/* Travellers */}
          <section className="flex flex-col gap-2">
            <h3 className="font-bold">נוסעים ({travellers.length})</h3>
            {travellers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {context === "agent"
                  ? "לא נמצאו שמות נוסעים בהזמנות — אפשר להוסיף במסך הבא."
                  : "לא נמצאו שמות נוסעים בהזמנות — אפשר להוסיף בשלב המשתתפים."}
              </p>
            ) : (
              travellers.map((t) => {
                const age = travellerAge(t, startDate);
                return (
                  <div key={t.key} className="flex flex-col gap-1 rounded-2xl border border-border p-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={t.name}
                        onChange={(e) => renameTraveller(t.key, e.target.value)}
                        dir="auto"
                        className="min-w-0 flex-1 bg-transparent text-sm font-semibold focus:outline-none"
                        aria-label="שם הנוסע"
                      />
                      {t.type && <Badge tone={t.type === "adult" ? "muted" : "sun"}>{TYPE_LABEL[t.type]}</Badge>}
                      {age != null && <Badge tone="primary">גיל {age}</Badge>}
                      <button
                        onClick={() => removeTraveller(t.key)}
                        className="grid size-8 shrink-0 place-items-center rounded-xl text-destructive"
                        aria-label="הסרה"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    {(t.preferences.length > 0 || (t.type === "child" && age == null)) && (
                      <div className="flex flex-wrap gap-x-2 ps-1 text-[11px] text-muted-foreground">
                        {t.preferences.length > 0 && <span>{t.preferences.map(prefLabel).join(", ")}</span>}
                        {t.type === "child" && age == null && <span>ילד — כדאי להשלים גיל</span>}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>

          {/* Bookings */}
          <section className="flex flex-col gap-2">
            <h3 className="font-bold">הזמנות ({activeBookings.length})</h3>
            {activeBookings.map(({ booking }) => (
              <Card key={booking.key} className="flex items-center gap-3 p-3 shadow-none">
                <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary-soft text-lg">
                  {DOC_EMOJI[booking.docType]}
                </div>
                <BookingSummary booking={booking} />
                <button
                  onClick={() => removeBooking(booking.key)}
                  className="grid size-8 shrink-0 place-items-center rounded-xl text-destructive"
                  aria-label="הסרת ההזמנה"
                >
                  <Trash2 className="size-4" />
                </button>
              </Card>
            ))}
            {activeItinerary.length > 0 && (
              <Card className="flex items-center gap-3 p-3 shadow-none">
                <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary-soft text-lg">🗓️</div>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">מסלול יומי</div>
                  <div className="text-xs text-muted-foreground">
                    {activeItinerary.length} פעילויות ב-{itineraryDays} ימים
                  </div>
                </div>
              </Card>
            )}
            <p className="text-xs text-muted-foreground">
              {active.some((i) => !i.file)
                ? "קודי הזמנה, מושבים וקבצים מהפעם הקודמת לא נשמרו. אפשר להוסיף אותם בטיול."
                : context === "agent"
                ? "פרטים מלאים (מושבים, טרמינלים, אסמכתאות) נשמרים בטיול, ואפשר לערוך אותם שם."
                : "פרטים מלאים (מושבים, טרמינלים, אסמכתאות) יופיעו לעריכה בשלב הלוגיסטיקה."}
            </p>
          </section>

          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setView("scan")}>
              <FilePlus className="size-4" />
              חזרה לקבצים
            </Button>
            <Button className="flex-1" variant="accent" disabled={!activeBookings.length && !activeItinerary.length} onClick={confirm}>
              <Sparkles className="size-4" />
              מילוי הטיול
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
