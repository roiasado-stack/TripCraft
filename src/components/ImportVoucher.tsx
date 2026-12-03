import { useRef, useState } from "react";
import { AlertTriangle, FileUp, Sparkles, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { mapInvokeError, scanErrorMessage } from "@/lib/ai";
import { useToast } from "@/hooks/use-toast";
import { Button, Chip, Field, Input, Modal, Segmented } from "@/components/ui";
import { wallOf } from "@/lib/flight-form";

/** Reads a File as a base64 data payload for the vision endpoint. Same shape as
 *  ImportParticipants' fileToBase64 — not exported there, so duplicated here
 *  rather than pulled into a shared util for one ~10-line helper. */
function fileToBase64(file: File): Promise<{ media_type: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(",");
      resolve({ media_type: file.type || "image/jpeg", data: result.slice(comma + 1) });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Same 24h select pattern as TransportTab.tsx: a native datetime-local input's
// hour format follows the OS/browser locale, not the page's lang="he" — a date
// input plus explicit 00-23 / 00-59 <select>s sidesteps that entirely.
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

function isoToDatePart(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function isoToHour(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? String(d.getHours()).padStart(2, "0") : "";
}
function isoToMinute(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? String(d.getMinutes()).padStart(2, "0") : "";
}
function partsToIso(date: string, hour: string, minute: string): string | null {
  if (!date) return null;
  const d = new Date(`${date}T${hour || "00"}:${minute || "00"}:00`);
  return isNaN(d.getTime()) ? null : d.toISOString();
}
/** A flight's ticket time stays a wall clock ("YYYY-MM-DDTHH:MM"), never read in the browser's zone. */
function wallParts(value: string | null): { date: string; hour: string; minute: string } {
  const wall = wallOf(value);
  return wall ? { date: wall.slice(0, 10), hour: wall.slice(11, 13), minute: wall.slice(14, 16) } : { date: "", hour: "", minute: "" };
}
function partsToWall(date: string, hour: string, minute: string): string | null {
  return date ? `${date}T${hour || "00"}:${minute || "00"}` : null;
}

const HINT_OPTIONS = [
  { value: "flight", label: "טיסה", emoji: "✈️" },
  { value: "hotel", label: "מלון", emoji: "🏨" },
  { value: "car", label: "רכב / העברה", emoji: "🚗" },
  { value: "other", label: "לא בטוח", emoji: "📄" },
] as const;
type Hint = (typeof HINT_OPTIONS)[number]["value"];

export type VoucherDocType = "flight" | "hotel" | "car";

export interface VoucherFlightData {
  direction: string; // outbound | inbound
  airline: string | null;
  flight_number: string | null;
  from_airport: string | null;
  to_airport: string | null;
  /** The ticket's wall clock at the departure / arrival airport ("YYYY-MM-DDTHH:MM[:SS]", no offset). */
  depart_at: string | null;
  arrive_at: string | null;
  from_terminal: string | null;
  to_terminal: string | null;
  seats: string | null;
  baggage: string | null;
  booking_ref: string | null;
  notes: string | null;
}
export interface VoucherHotelData {
  hotel_name: string;
  address: string | null;
  check_in: string | null; // DATE
  check_out: string | null; // DATE
  booking_ref: string | null;
  phone: string | null;
  url: string | null;
  notes: string | null;
}
export interface VoucherCarData {
  provider: string | null;
  pickup_location: string | null;
  dropoff_location: string | null;
  pickup_at: string | null; // ISO
  return_at: string | null; // ISO
  booking_ref: string | null;
  phone: string | null;
  url: string | null;
  notes: string | null;
}
export type VoucherData = VoucherFlightData | VoucherHotelData | VoucherCarData;

/** A reviewed voucher. A flight document can hold several segments (outbound,
 *  return, connection legs) — always at least one; hotel/car stay a single record. */
export type VoucherResult =
  | { docType: "flight"; data: VoucherFlightData[] }
  | { docType: "hotel"; data: VoucherHotelData }
  | { docType: "car"; data: VoucherCarData };

/** Flight segments from a `voucher` response: the `segments` array when present,
 *  else the single `data` record (older function deployments). Already
 *  sanitized server-side; this only fills missing keys with blanks. */
export function flightSegmentsFrom(res: { data?: Record<string, unknown> | null; segments?: unknown }): VoucherFlightData[] {
  const segs = Array.isArray(res.segments)
    ? res.segments.filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    : [];
  const raw = segs.length ? segs : res.data ? [res.data] : [];
  return raw.map((s) => ({ ...blankFlight, ...(s as Partial<VoucherFlightData>) }));
}

export const blankFlight: VoucherFlightData = {
  direction: "outbound",
  airline: null,
  flight_number: null,
  from_airport: null,
  to_airport: null,
  depart_at: null,
  arrive_at: null,
  from_terminal: null,
  to_terminal: null,
  seats: null,
  baggage: null,
  booking_ref: null,
  notes: null,
};
export const blankHotel: VoucherHotelData = {
  hotel_name: "",
  address: null,
  check_in: null,
  check_out: null,
  booking_ref: null,
  phone: null,
  url: null,
  notes: null,
};
export const blankCar: VoucherCarData = {
  provider: null,
  pickup_location: null,
  dropoff_location: null,
  pickup_at: null,
  return_at: null,
  booking_ref: null,
  phone: null,
  url: null,
  notes: null,
};

/** A date + 24h-time pair of controls, matching TransportTab's departure fields.
 *  `wall`: the value is a ticket wall clock (flights), kept as typed with no zone;
 *  otherwise an instant in the browser's zone (cars, unchanged). */
function DateTimeFields({
  dateLabel,
  timeLabel,
  iso,
  onChange,
  wall = false,
}: {
  dateLabel: string;
  timeLabel: string;
  iso: string | null;
  onChange: (iso: string | null) => void;
  wall?: boolean;
}) {
  const parts = wall ? wallParts(iso) : { date: isoToDatePart(iso), hour: isoToHour(iso), minute: isoToMinute(iso) };
  const { date, hour, minute } = parts;
  const set = (d: string, h: string, m: string) => onChange(wall ? partsToWall(d, h, m) : partsToIso(d, h, m));
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label={dateLabel}>
        <Input type="date" value={date} onChange={(e) => set(e.target.value, hour, minute)} />
      </Field>
      <Field label={timeLabel}>
        <div className="flex items-center gap-1">
          <select
            value={hour}
            onChange={(e) => set(date, e.target.value, minute)}
            className="h-12 flex-1 rounded-2xl border border-input bg-card px-1 text-center text-sm"
          >
            <option value="">--</option>
            {HOURS.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <span className="font-bold text-muted-foreground">:</span>
          <select
            value={minute}
            onChange={(e) => set(date, hour, e.target.value)}
            className="h-12 flex-1 rounded-2xl border border-input bg-card px-1 text-center text-sm"
          >
            <option value="">--</option>
            {MINUTES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </Field>
    </div>
  );
}

function FlightFields({
  data,
  patch,
}: {
  data: VoucherFlightData;
  patch: (p: Partial<VoucherFlightData>) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        options={[
          { value: "outbound", label: "הלוך" },
          { value: "inbound", label: "חזור" },
        ]}
        value={data.direction === "inbound" ? "inbound" : "outbound"}
        onChange={(v) => patch({ direction: v })}
      />
      <div className="grid grid-cols-2 gap-2">
        <Field label="חברת תעופה">
          <Input value={data.airline ?? ""} onChange={(e) => patch({ airline: e.target.value })} />
        </Field>
        <Field label="מספר טיסה">
          <Input value={data.flight_number ?? ""} onChange={(e) => patch({ flight_number: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="משדה">
          <Input
            value={data.from_airport ?? ""}
            onChange={(e) => patch({ from_airport: e.target.value })}
            placeholder="TLV"
          />
        </Field>
        <Field label="לשדה">
          <Input
            value={data.to_airport ?? ""}
            onChange={(e) => patch({ to_airport: e.target.value })}
            placeholder="CDG"
          />
        </Field>
      </div>
      <DateTimeFields
        dateLabel="תאריך המראה"
        timeLabel="שעת המראה (24 שעות)"
        iso={data.depart_at}
        onChange={(iso) => patch({ depart_at: iso })}
        wall
      />
      <DateTimeFields
        dateLabel="תאריך נחיתה"
        timeLabel="שעת נחיתה (24 שעות)"
        iso={data.arrive_at}
        onChange={(iso) => patch({ arrive_at: iso })}
        wall
      />
      <div className="grid grid-cols-2 gap-2">
        <Field label="טרמינל יציאה">
          <Input value={data.from_terminal ?? ""} onChange={(e) => patch({ from_terminal: e.target.value })} />
        </Field>
        <Field label="טרמינל נחיתה">
          <Input value={data.to_terminal ?? ""} onChange={(e) => patch({ to_terminal: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="מושבים">
          <Input value={data.seats ?? ""} onChange={(e) => patch({ seats: e.target.value })} />
        </Field>
        <Field label="כבודה">
          <Input value={data.baggage ?? ""} onChange={(e) => patch({ baggage: e.target.value })} />
        </Field>
      </div>
      <Field label="אסמכתה">
        <Input value={data.booking_ref ?? ""} onChange={(e) => patch({ booking_ref: e.target.value })} />
      </Field>
      <Field label="הערות">
        <Input value={data.notes ?? ""} onChange={(e) => patch({ notes: e.target.value })} />
      </Field>
    </div>
  );
}

function HotelFields({
  data,
  patch,
}: {
  data: VoucherHotelData;
  patch: (p: Partial<VoucherHotelData>) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Field label="שם המלון">
        <Input value={data.hotel_name} onChange={(e) => patch({ hotel_name: e.target.value })} />
      </Field>
      <Field label="כתובת">
        <Input value={data.address ?? ""} onChange={(e) => patch({ address: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="צ'ק אין">
          <Input
            type="date"
            value={data.check_in ?? ""}
            onChange={(e) => patch({ check_in: e.target.value || null })}
          />
        </Field>
        <Field label="צ'ק אאוט">
          <Input
            type="date"
            value={data.check_out ?? ""}
            onChange={(e) => patch({ check_out: e.target.value || null })}
          />
        </Field>
      </div>
      <Field label="אסמכתה">
        <Input value={data.booking_ref ?? ""} onChange={(e) => patch({ booking_ref: e.target.value })} />
      </Field>
      <Field label="טלפון">
        <Input dir="ltr" className="text-right" value={data.phone ?? ""} onChange={(e) => patch({ phone: e.target.value })} />
      </Field>
      <Field label="אתר המלון">
        <Input
          dir="ltr"
          className="text-right"
          value={data.url ?? ""}
          onChange={(e) => patch({ url: e.target.value })}
          placeholder="https://…"
        />
      </Field>
      <Field label="הערות">
        <Input value={data.notes ?? ""} onChange={(e) => patch({ notes: e.target.value })} />
      </Field>
    </div>
  );
}

function CarFields({
  data,
  patch,
}: {
  data: VoucherCarData;
  patch: (p: Partial<VoucherCarData>) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Field label="ספק">
        <Input value={data.provider ?? ""} onChange={(e) => patch({ provider: e.target.value })} />
      </Field>
      <Field label="נקודת איסוף">
        <Input value={data.pickup_location ?? ""} onChange={(e) => patch({ pickup_location: e.target.value })} />
      </Field>
      <Field label="נקודת החזרה">
        <Input value={data.dropoff_location ?? ""} onChange={(e) => patch({ dropoff_location: e.target.value })} />
      </Field>
      <DateTimeFields
        dateLabel="תאריך איסוף"
        timeLabel="שעת איסוף (24 שעות)"
        iso={data.pickup_at}
        onChange={(iso) => patch({ pickup_at: iso })}
      />
      <DateTimeFields
        dateLabel="תאריך החזרה"
        timeLabel="שעת החזרה (24 שעות)"
        iso={data.return_at}
        onChange={(iso) => patch({ return_at: iso })}
      />
      <Field label="אסמכתה">
        <Input value={data.booking_ref ?? ""} onChange={(e) => patch({ booking_ref: e.target.value })} />
      </Field>
      <Field label="טלפון">
        <Input dir="ltr" className="text-right" value={data.phone ?? ""} onChange={(e) => patch({ phone: e.target.value })} />
      </Field>
      <Field label="קישור להזמנה">
        <Input
          dir="ltr"
          className="text-right"
          value={data.url ?? ""}
          onChange={(e) => patch({ url: e.target.value })}
          placeholder="https://…"
        />
      </Field>
      <Field label="הערות">
        <Input value={data.notes ?? ""} onChange={(e) => patch({ notes: e.target.value })} />
      </Field>
    </div>
  );
}

export function ImportVoucher({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  /** Receives the classified, already user-edited result (every flight segment
   *  for a flight document) and the original source file — once per document,
   *  however many segments it holds. Callers decide whether to insert rows,
   *  also save the file to Storage, or (in the Wizard, pre-trip) just stage it
   *  locally. Nothing is written by this component itself. */
  onConfirm: (result: VoucherResult, sourceFile: File | null) => void | Promise<void>;
}) {
  const toast = useToast();
  const [hint, setHint] = useState<Hint>("other");
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [result, setResult] = useState<VoucherResult | null>(null);
  const [notFound, setNotFound] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setHint("other");
    setScanning(false);
    setSourceFile(null);
    setResult(null);
    setNotFound(false);
  };
  const close = () => {
    reset();
    onClose();
  };

  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    if (fileRef.current) fileRef.current.value = "";
    if (!files.length) return;
    if (files.length > 8) {
      toast.error("עד 8 קבצים בבת אחת.");
      return;
    }
    setNotFound(false);
    setScanning(true);
    try {
      const images = await Promise.all(files.map(fileToBase64));
      const { data, error } = await supabase.functions.invoke("generate", {
        body: { kind: "voucher", images, hint: hint === "other" ? undefined : hint },
      });
      if (error) {
        toast.error(scanErrorMessage(await mapInvokeError(error), "סריקת השובר נכשלה. נסו שוב."));
        return;
      }
      const res = data as { ok?: boolean; doc_type?: string; data?: Record<string, unknown> | null; segments?: unknown };
      if (!res?.ok || !res.doc_type || res.doc_type === "unknown" || !res.data) {
        setNotFound(true);
        return;
      }
      // The primary document, kept for callers that also upload the source
      // file to Storage. Multiple images (e.g. several pages of one voucher)
      // are all sent for extraction, but only the first is preserved as the
      // saved file — a documented simplification, same spirit as passport
      // scanning not saving the source photos at all.
      setSourceFile(files[0] ?? null);
      let segmentCount = 1;
      if (res.doc_type === "flight") {
        const segments = flightSegmentsFrom(res);
        segmentCount = segments.length;
        setResult({ docType: "flight", data: segments });
      } else if (res.doc_type === "hotel") {
        setResult({ docType: "hotel", data: { ...blankHotel, ...(res.data as Partial<VoucherHotelData>) } });
      } else if (res.doc_type === "car") {
        setResult({ docType: "car", data: { ...blankCar, ...(res.data as Partial<VoucherCarData>) } });
      } else {
        setNotFound(true);
        return;
      }
      toast.success(segmentCount > 1 ? `השובר זוהה — ${segmentCount} טיסות 🧾` : "השובר זוהה 🧾");
    } catch {
      toast.error("סריקת השובר נכשלה.");
    } finally {
      setScanning(false);
    }
  };

  const confirm = async () => {
    if (!result) return;
    if (result.docType === "hotel" && !result.data.hotel_name.trim()) {
      toast.error("שם המלון חובה");
      return;
    }
    setBusy(true);
    try {
      await onConfirm(result, sourceFile);
      close();
    } finally {
      setBusy(false);
    }
  };

  const patchFlight = (index: number, patch: Partial<VoucherFlightData>) =>
    setResult((r) =>
      r && r.docType === "flight"
        ? { ...r, data: r.data.map((seg, i) => (i === index ? { ...seg, ...patch } : seg)) }
        : r,
    );
  /** At least one segment always remains — the remove control is hidden at one. */
  const removeFlight = (index: number) =>
    setResult((r) =>
      r && r.docType === "flight" && r.data.length > 1 ? { ...r, data: r.data.filter((_, i) => i !== index) } : r,
    );
  const patchHotel = (patch: Partial<VoucherHotelData>) =>
    setResult((r) => (r && r.docType === "hotel" ? { ...r, data: { ...r.data, ...patch } } : r));
  const patchCar = (patch: Partial<VoucherCarData>) =>
    setResult((r) => (r && r.docType === "car" ? { ...r, data: { ...r.data, ...patch } } : r));

  const flightCount = result?.docType === "flight" ? result.data.length : 0;

  const title = !result
    ? "סריקת שובר הזמנה"
    : result.docType === "flight"
      ? flightCount > 1
        ? "בדיקת פרטי הטיסות"
        : "בדיקת פרטי הטיסה"
      : result.docType === "hotel"
        ? "בדיקת פרטי המלון"
        : "בדיקת פרטי הרכב/ההעברה";

  return (
    <Modal open={open} onClose={close} title={title}>
      {!result ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            צלם או בחר תמונה/PDF של אישור טיסה, מלון או רכב — נזהה את הפרטים אוטומטית ונציג טופס לבדיקה
            לפני שמירה.
          </p>

          <div>
            <div className="mb-1.5 text-sm font-semibold">מה זה?</div>
            <div className="flex flex-wrap gap-1.5">
              {HINT_OPTIONS.map((o) => (
                <Chip key={o.value} active={hint === o.value} onClick={() => setHint(o.value)}>
                  {o.emoji} {o.label}
                </Chip>
              ))}
            </div>
          </div>

          <Button size="lg" loading={scanning} onClick={() => fileRef.current?.click()}>
            <Sparkles className="size-5" />
            סריקת שובר
          </Button>
          {/* No `capture` attribute: see DocumentsTab.tsx for why — forcing
              camera-only skips iOS's native picker sheet, which is also how
              Drive-provider uploads show up as a source. */}
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={onFiles} />
          <p className="-mt-1 text-center text-xs text-muted-foreground">
            עד 8 תמונות/מסמכי PDF. דורש הפעלת AI.
          </p>

          {notFound && (
            <div className="flex gap-2 rounded-2xl bg-destructive/10 p-3 text-xs text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              <span>לא זוהה כשובר הזמנה — נסה תמונה ברורה יותר.</span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="rounded-2xl bg-primary-soft p-3 text-sm font-semibold text-secondary-foreground">
            {result.docType === "flight" &&
              (flightCount > 1
                ? `זוהו ${flightCount} טיסות. אפשר לתקן או להסיר לפני ההוספה:`
                : "זוהתה טיסה. אפשר לתקן לפני ההוספה:")}
            {result.docType === "hotel" && "זוהה אישור מלון. אפשר לתקן לפני ההוספה:"}
            {result.docType === "car" && "זוהה אישור רכב/העברה. אפשר לתקן לפני ההוספה:"}
          </div>

          {result.docType === "flight" &&
            (result.data.length === 1 ? (
              <FlightFields data={result.data[0]} patch={(p) => patchFlight(0, p)} />
            ) : (
              result.data.map((seg, i) => (
                <div key={i} className="flex flex-col gap-3 rounded-2xl border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">
                      טיסה {i + 1} · {seg.direction === "inbound" ? "חזור" : "הלוך"}
                    </span>
                    <button
                      onClick={() => removeFlight(i)}
                      className="grid size-8 shrink-0 place-items-center rounded-xl text-destructive"
                      aria-label="הסרת הטיסה"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  <FlightFields data={seg} patch={(p) => patchFlight(i, p)} />
                </div>
              ))
            ))}
          {result.docType === "hotel" && <HotelFields data={result.data} patch={patchHotel} />}
          {result.docType === "car" && <CarFields data={result.data} patch={patchCar} />}

          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="flex-1"
              onClick={() => {
                setResult(null);
                setSourceFile(null);
              }}
            >
              חזרה
            </Button>
            <Button className="flex-1" variant="accent" loading={busy} onClick={confirm}>
              <FileUp className="size-4" />
              הוספה
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
