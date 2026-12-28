// A new trip that was started in the wizard (/new) and not finished, kept on this device only
// (localStorage, one entry per user id) so the user can come back to it (#169).
//
// Privacy: every stored object is built field by field from an allow-list, both when writing and
// when reading. Never add here: File objects or file names, booking codes, ticket numbers, seats,
// links, free-text notes, birth dates or prices. See /privacy.
import type { ScannedPassenger, ScanItem, ScanSnapshot, TravellerDraft } from "@/components/ImportBookings";
import type { VoucherCarData, VoucherData, VoucherDocType, VoucherFlightData, VoucherHotelData } from "@/components/ImportVoucher";
import type { FlightDraft, PartDraft, StayDraft, TransferDraft } from "./trip-drafts";
import type { ParsedItem } from "./import-itinerary";
import { ageOn } from "./trip-dates";
import { AGE_RANGES, BUDGET_LEVELS, TRIP_TYPES } from "./trip-options";

export const DRAFT_VERSION = 1;
export const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const KEY_PREFIX = "tripcraft-new-trip:";
const LAST_STEP = 3;

export const draftKey = (userId: string) => `${KEY_PREFIX}${userId}`;

/** Everything the wizard holds before the trip exists. */
export type WizardDraft = {
  step: number;
  destination: string;
  title: string;
  startDate: string;
  endDate: string;
  tripType: string;
  budget: string;
  guideName: string;
  guidePhone: string;
  autoGenerate: boolean;
  participants: PartDraft[];
  flights: FlightDraft[];
  stays: StayDraft[];
  transfers: TransferDraft[];
  /** Scanned documents the user has not confirmed yet. */
  scan: ScanSnapshot | null;
};

/* ------------------------------- Allow-lists ------------------------------- */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const list = <T>(v: unknown, read: (o: Obj, index: number) => T): T[] => (Array.isArray(v) ? v.filter(isObj).map(read) : []);
const passengerType = (v: unknown) => (v === "adult" || v === "child" || v === "infant" ? v : null);
const exactAge = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 120 ? v : null);

const readParticipant = (o: Obj): PartDraft => ({
  name: str(o.name),
  ageMode: o.ageMode === "range" ? "range" : "age",
  age: str(o.age),
  age_range: str(o.age_range) || AGE_RANGES[5],
  preferences: strings(o.preferences),
  type: passengerType(o.type),
});

const readFlight = (o: Obj): FlightDraft => ({
  direction: o.direction === "inbound" ? "inbound" : "outbound",
  airline: str(o.airline),
  flight_number: str(o.flight_number),
  from_airport: str(o.from_airport),
  to_airport: str(o.to_airport),
  depart_at: str(o.depart_at),
  arrive_at: orNull(o.arrive_at),
  from_terminal: orNull(o.from_terminal),
  to_terminal: orNull(o.to_terminal),
  baggage: orNull(o.baggage),
});

const readStay = (o: Obj): StayDraft => ({
  hotel_name: str(o.hotel_name),
  address: str(o.address),
  check_in: str(o.check_in),
  check_out: str(o.check_out),
  booking_ref: "",
  phone: orNull(o.phone),
});

const readTransfer = (o: Obj): TransferDraft => ({
  kind: str(o.kind) || "transfer",
  provider: str(o.provider),
  pickup_location: str(o.pickup_location),
  pickup_at: str(o.pickup_at),
  dropoff_location: orNull(o.dropoff_location),
  return_at: orNull(o.return_at),
  phone: orNull(o.phone),
});

/** One scanned booking: the voucher's own shape, with everything we don't keep left blank. */
function readBooking(o: Obj): { docType: VoucherDocType; data: VoucherData } | null {
  const d = isObj(o.data) ? o.data : null;
  if (!d) return null;
  if (o.docType === "flight") {
    const data: VoucherFlightData = {
      direction: d.direction === "inbound" ? "inbound" : "outbound",
      airline: orNull(d.airline),
      flight_number: orNull(d.flight_number),
      from_airport: orNull(d.from_airport),
      to_airport: orNull(d.to_airport),
      depart_at: orNull(d.depart_at),
      arrive_at: orNull(d.arrive_at),
      from_terminal: orNull(d.from_terminal),
      to_terminal: orNull(d.to_terminal),
      seats: null,
      baggage: orNull(d.baggage),
      booking_ref: null,
      notes: null,
    };
    return { docType: "flight", data };
  }
  if (o.docType === "hotel") {
    const data: VoucherHotelData = {
      hotel_name: str(d.hotel_name),
      address: orNull(d.address),
      check_in: orNull(d.check_in),
      check_out: orNull(d.check_out),
      booking_ref: null,
      phone: orNull(d.phone),
      url: null,
      notes: null,
    };
    return { docType: "hotel", data };
  }
  if (o.docType === "car") {
    const data: VoucherCarData = {
      provider: orNull(d.provider),
      pickup_location: orNull(d.pickup_location),
      dropoff_location: orNull(d.dropoff_location),
      pickup_at: orNull(d.pickup_at),
      return_at: orNull(d.return_at),
      booking_ref: null,
      phone: orNull(d.phone),
      url: null,
      notes: null,
    };
    return { docType: "car", data };
  }
  return null;
}

const readPassenger = (o: Obj): ScannedPassenger => ({
  name: str(o.name),
  type: passengerType(o.type),
  birth_date: null,
  age: exactAge(o.age),
  preferences: strings(o.preferences),
});

const readTraveller = (o: Obj): TravellerDraft => ({ key: str(o.key), ...readPassenger(o) });

/** A programme row's place in time only: the wizard just counts and dates these, and the printed
 *  text can hold a booking code. The numbered title keeps rows apart. */
const readProgrammeRow = (o: Obj, index: number): ParsedItem => ({
  day_date: str(o.day_date),
  start_time: orNull(o.start_time),
  title: `פעילות ${index + 1}`,
  description: null,
  category: str(o.category),
  location: null,
});

/**
 * Finished scans only: a file still being read when the page closed can't be continued (its File
 * is gone), and a failed one has nothing to restore. Items are renumbered from 1 (and `merged`
 * with them), so the caller can number new files after them.
 */
function readScan(v: unknown): ScanSnapshot | null {
  if (!isObj(v)) return null;
  const mergedIds: unknown[] = Array.isArray(v.merged) ? v.merged : [];
  const items: ScanItem[] = [];
  const merged: number[] = [];
  for (const o of Array.isArray(v.items) ? v.items.filter(isObj) : []) {
    if (o.status !== "done") continue;
    const bookings = list(o.bookings, (b) => (b.removed === true ? null : readBooking(b))).filter((b) => b !== null);
    const itinerary = list(o.itinerary, readProgrammeRow).filter((r) => r.day_date);
    if (!bookings.length && !itinerary.length) continue;
    const id = items.length + 1;
    const isMerged = mergedIds.includes(o.id);
    if (isMerged) merged.push(id);
    items.push({
      id,
      file: null,
      status: "done",
      bookings: bookings.map((b, i) => ({ key: `${id}-${i}`, ...b, removed: false })),
      destination: orNull(o.destination),
      // Already on the review's traveller list: merged passengers are never read again.
      passengers: isMerged ? [] : list(o.passengers, readPassenger).filter((p) => p.name),
      itinerary,
    });
  }
  if (!items.length) return null;
  const touched = isObj(v.touched) ? v.touched : {};
  return {
    view: v.view === "review" ? "review" : "scan",
    items,
    destination: str(v.destination),
    startDate: str(v.startDate),
    endDate: str(v.endDate),
    touched: { destination: touched.destination === true, dates: touched.dates === true },
    travellers: list(v.travellers, readTraveller).filter((t) => t.key),
    dismissed: strings(v.dismissed),
    merged,
  };
}

function readDraft(o: Obj): WizardDraft {
  const step = typeof o.step === "number" && Number.isInteger(o.step) ? o.step : 0;
  return {
    step: Math.min(Math.max(step, 0), LAST_STEP),
    destination: str(o.destination),
    title: str(o.title),
    startDate: str(o.startDate),
    endDate: str(o.endDate),
    tripType: TRIP_TYPES.some((t) => t.value === o.tripType) ? str(o.tripType) : "family",
    budget: BUDGET_LEVELS.some((b) => b.value === o.budget) ? str(o.budget) : "mid",
    guideName: str(o.guideName),
    guidePhone: str(o.guidePhone),
    autoGenerate: o.autoGenerate === true,
    participants: list(o.participants, readParticipant),
    flights: list(o.flights, readFlight),
    stays: list(o.stays, readStay),
    transfers: list(o.transfers, readTransfer),
    scan: readScan(o.scan),
  };
}

/* ------------------------------ Pure functions ----------------------------- */

/**
 * A scanned traveller with the age worked out and the birth date dropped, so the date never
 * leaves the scan screen's memory. An age kept from an earlier visit is used as it is.
 */
export function withoutBirthDate<T extends { birth_date: string | null; age?: number | null }>(p: T, onDate: string): T {
  return { ...p, age: p.birth_date ? ageOn(p.birth_date, onDate) : (p.age ?? null), birth_date: null };
}

/** Worth keeping: a destination, a named traveller, a booking with something in it, or a finished scan. */
export function hasDraftContent(d: WizardDraft): boolean {
  const filled = (...values: string[]) => values.some((v) => v.trim() !== "");
  return (
    filled(d.destination) ||
    d.participants.some((p) => filled(p.name)) ||
    d.flights.some((f) => filled(f.airline, f.flight_number, f.from_airport, f.to_airport, f.depart_at)) ||
    d.stays.some((s) => filled(s.hotel_name, s.address, s.check_in, s.check_out)) ||
    d.transfers.some((t) => filled(t.provider, t.pickup_location, t.pickup_at)) ||
    d.scan !== null
  );
}

/** The destination to show for a draft; "" when none is known yet. */
export function draftDestination(d: WizardDraft): string {
  return (
    d.destination.trim() || d.scan?.destination.trim() || d.scan?.items.find((i) => i.destination)?.destination || ""
  );
}

export function serializeDraft(userId: string, draft: WizardDraft, now: number): string {
  return JSON.stringify({ v: DRAFT_VERSION, userId, savedAt: now, draft: readDraft(draft) });
}

/** The stored draft, or null when it is corrupt, from another version or user, expired, or empty. */
export function parseDraft(raw: string, userId: string, now: number): WizardDraft | null {
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(o) || o.v !== DRAFT_VERSION || o.userId !== userId || !isObj(o.draft)) return null;
  // abs: a device clock that was ahead must not keep the draft for longer than promised.
  if (typeof o.savedAt !== "number" || Math.abs(now - o.savedAt) >= DRAFT_TTL_MS) return null;
  const draft = readDraft(o.draft);
  return hasDraftContent(draft) ? draft : null;
}

/* --------------------------------- Storage --------------------------------- */
// Every access is guarded: blocked or full storage must never break the wizard.

export function removeTripDraft(userId: string): void {
  try {
    localStorage.removeItem(draftKey(userId));
  } catch {
    // storage blocked: nothing was stored
  }
}

/** The user's unfinished trip. Anything unusable (expired, corrupt, older version) is deleted on the way. */
export function loadTripDraft(userId: string, now = Date.now()): WizardDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(userId));
    if (raw === null) return null;
    const draft = parseDraft(raw, userId, now);
    if (!draft) removeTripDraft(userId);
    return draft;
  } catch {
    return null;
  }
}

/** Saves the wizard as it is now; an emptied wizard deletes the entry. */
export function saveTripDraft(userId: string, draft: WizardDraft, now = Date.now()): void {
  if (!hasDraftContent(draft)) {
    removeTripDraft(userId);
    return;
  }
  try {
    // The 14 days count from the last change: only opening the draft again must not extend them.
    const stored = loadTripDraft(userId, now);
    if (stored && JSON.stringify(stored) === JSON.stringify(readDraft(draft))) return;
    localStorage.setItem(draftKey(userId), serializeDraft(userId, draft, now));
  } catch {
    // storage blocked or full: the wizard goes on without a saved draft
  }
}

function storedKeys(): string[] {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
    (key): key is string => !!key?.startsWith(KEY_PREFIX),
  );
}

/** Sign-out: nothing of an unfinished trip stays in this browser. */
export function clearTripDrafts(): void {
  try {
    for (const key of storedKeys()) localStorage.removeItem(key);
  } catch {
    // storage blocked: nothing was stored
  }
}

/** App start and sign-in: drops expired drafts, and every other account's once someone is signed in. */
export function purgeTripDrafts(activeUserId: string | null, now = Date.now()): void {
  try {
    for (const key of storedKeys()) {
      const owner = key.slice(KEY_PREFIX.length);
      const foreign = activeUserId !== null && owner !== activeUserId;
      if (foreign || !parseDraft(localStorage.getItem(key) ?? "", owner, now)) localStorage.removeItem(key);
    }
  } catch {
    // storage blocked: nothing was stored
  }
}
