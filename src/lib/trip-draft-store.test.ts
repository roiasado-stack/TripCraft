import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanItem, ScanSnapshot } from "@/components/ImportBookings";
import type { FlightDraft } from "./trip-drafts";
import {
  clearTripDrafts,
  draftDestination,
  draftKey,
  DRAFT_TTL_MS,
  hasDraftContent,
  loadTripDraft,
  parseDraft,
  purgeTripDrafts,
  saveTripDraft,
  serializeDraft,
  withoutBirthDate,
  type WizardDraft,
} from "./trip-draft-store";

const NOW = Date.UTC(2026, 11, 28, 9, 0);
const A = "user-a";
const B = "user-b";

const empty: WizardDraft = {
  step: 0, destination: "", title: "", startDate: "", endDate: "", tripType: "family", budget: "mid",
  guideName: "", guidePhone: "", autoGenerate: false, participants: [], flights: [], stays: [], transfers: [], scan: null,
};
const flight = (from: string, to: string, depart: string, direction: "outbound" | "inbound" = "outbound"): FlightDraft => ({
  direction, airline: "Demo Air", flight_number: "DM1", from_airport: from, to_airport: to, depart_at: depart,
  arrive_at: null, from_terminal: "3", to_terminal: null, baggage: "23kg",
});
const file = { name: "SECRETFILE.pdf" } as File;

const scanItem = (id: number, over: Partial<ScanItem> = {}): ScanItem => ({
  id, file, status: "done", destination: "אתונה", itinerary: [],
  passengers: [{ name: "Noa Demo", type: "child", birth_date: "2018-03-04", preferences: [] }],
  bookings: [{
    key: `${id}-0`, docType: "hotel", removed: false,
    data: {
      hotel_name: "Hotel Demo", address: null, check_in: "2027-04-13", check_out: "2027-04-16",
      booking_ref: "SECRETREF", phone: null, url: "https://x.test/SECRETURL", notes: "SECRETNOTE",
    },
  }],
  ...over,
});
const scan = (items: ScanItem[], over: Partial<ScanSnapshot> = {}): ScanSnapshot => ({
  view: "review", items, destination: "אתונה", startDate: "2027-04-13", endDate: "2027-04-16",
  touched: { destination: false, dates: true }, travellers: [], dismissed: [], merged: [], ...over,
});
const roundTrip = (d: WizardDraft, now = NOW) => parseDraft(serializeDraft(A, d, NOW), A, now);

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
beforeEach(() => vi.stubGlobal("localStorage", fakeStorage()));

describe("round trip", () => {
  it("restores a multi-stop trip with domestic flights, every leg in place", () => {
    const d: WizardDraft = {
      ...empty, step: 3, destination: "וייטנאם", startDate: "2027-02-01", endDate: "2027-02-14", autoGenerate: true,
      participants: [{ name: "דנה", ageMode: "age", age: "9", age_range: "4-7", preferences: ["kosher"], type: "child" }],
      flights: [
        flight("TLV", "HAN", "2027-02-01T22:10"),
        flight("HAN", "DAD", "2027-02-05T09:00"),
        flight("DAD", "SGN", "2027-02-09T11:30"),
        flight("SGN", "TLV", "2027-02-14T01:00", "inbound"),
      ],
    };
    expect(roundTrip(d)).toEqual(d);
  });

  it("brings an unconfirmed scan back to its review, without a file", () => {
    const back = roundTrip({ ...empty, scan: scan([scanItem(1)]) })!;
    expect(back.scan!.view).toBe("review");
    expect(back.scan!.items[0]).toMatchObject({ id: 1, file: null, status: "done" });
    expect(back.scan!.items[0].bookings[0].data).toMatchObject({ hotel_name: "Hotel Demo", check_in: "2027-04-13" });
    expect(draftDestination(back)).toBe("אתונה");
  });

  it("drops unfinished scans and removed bookings, and renumbers items with their merged marks", () => {
    const removed = scanItem(4);
    removed.bookings[0].removed = true;
    const items = [scanItem(2, { status: "scanning", bookings: [] }), removed, scanItem(5), scanItem(7)];
    const back = roundTrip({ ...empty, scan: scan(items, { merged: [7], dismissed: ["demo noa"] }) })!.scan!;
    expect(back.items.map((i) => i.id)).toEqual([1, 2]);
    expect(back.items[1].bookings[0].key).toBe("2-0");
    expect(back.merged).toEqual([2]);
    expect(back.dismissed).toEqual(["demo noa"]);
    expect(back.items[0].passengers).toHaveLength(1);
    expect(back.items[1].passengers).toHaveLength(0);
  });
});

describe("what is never stored", () => {
  it("keeps out files, booking codes, seats, links, notes and birth dates", () => {
    const secret = { booking_ref: "SECRETREF", notes: "SECRETNOTE", source_file: file };
    const raw = serializeDraft(A, {
      ...empty, destination: "רומא",
      flights: [{ ...flight("TLV", "FCO", "2027-04-13T06:00"), ...secret, seats: "SECRETSEAT" }],
      stays: [{ hotel_name: "H", address: "", check_in: "", check_out: "", url: "SECRETURL", ...secret }],
      transfers: [{ kind: "rental", provider: "P", pickup_location: "", pickup_at: "", url: "SECRETURL", ...secret }],
      scan: scan([scanItem(1, {
        itinerary: [{ day_date: "2027-04-14", start_time: "09:00", title: "איסוף, אישור SECRETREF", description: "SECRETNOTE", category: "transport", location: "SECRETNOTE" }],
      })], {
        travellers: [{ key: "demo noa", name: "Noa Demo", type: "child", birth_date: "2018-03-04", preferences: [] }],
      }),
    }, NOW);
    expect(raw).not.toMatch(/SECRET/);
    expect(raw).not.toContain("2018-03-04");
  });

  it("keeps the age in place of the birth date", () => {
    const p = withoutBirthDate({ birth_date: "2018-03-04", age: null }, "2027-04-13");
    expect(p).toEqual({ birth_date: null, age: 9 });
    expect(withoutBirthDate(p, "2028-04-13")).toEqual(p);
  });
});

describe("unusable drafts", () => {
  const raw = serializeDraft(A, { ...empty, destination: "רומא" }, NOW);
  it("expires 14 days after the last change", () => {
    expect(parseDraft(raw, A, NOW + DRAFT_TTL_MS - 1)).not.toBeNull();
    expect(parseDraft(raw, A, NOW + DRAFT_TTL_MS)).toBeNull();
  });
  it("ignores another user, corrupt JSON, another version and wrong shapes", () => {
    expect(parseDraft(raw, B, NOW)).toBeNull();
    for (const bad of ["", "{", "null", "[]", '"x"', raw.replace('"v":1', '"v":0'), '{"v":1,"userId":"user-a","savedAt":1}'])
      expect(parseDraft(bad, A, NOW)).toBeNull();
    const odd = JSON.stringify({ v: 1, userId: A, savedAt: NOW, draft: { destination: "רומא", flights: [null, 3], scan: { items: "x" }, step: 99 } });
    expect(parseDraft(odd, A, NOW)).toMatchObject({ destination: "רומא", flights: [], scan: null, step: 3 });
  });
  it("an untouched wizard has nothing to keep", () => {
    expect(hasDraftContent(empty)).toBe(false);
    expect(hasDraftContent({ ...empty, startDate: "2027-01-01" })).toBe(false);
  });
});

describe("storage", () => {
  const d = { ...empty, destination: "רומא" };
  it("saves per user, and an emptied wizard deletes the entry", () => {
    saveTripDraft(A, d, NOW);
    expect(loadTripDraft(B, NOW)).toBeNull();
    expect(loadTripDraft(A, NOW)?.destination).toBe("רומא");
    saveTripDraft(A, empty, NOW);
    expect(localStorage.getItem(draftKey(A))).toBeNull();
  });
  it("reopening without a change does not extend the 14 days", () => {
    saveTripDraft(A, d, NOW);
    saveTripDraft(A, d, NOW + DRAFT_TTL_MS - 1);
    expect(loadTripDraft(A, NOW + DRAFT_TTL_MS)).toBeNull();
    expect(localStorage.getItem(draftKey(A))).toBeNull();
  });
  it("sign-in drops other accounts' drafts; with nobody signed in only expired ones go", () => {
    saveTripDraft(A, d, NOW);
    purgeTripDrafts(null, NOW);
    expect(loadTripDraft(A, NOW)).not.toBeNull();
    purgeTripDrafts(B, NOW);
    expect(localStorage.getItem(draftKey(A))).toBeNull();
    saveTripDraft(A, d, NOW);
    purgeTripDrafts(null, NOW + DRAFT_TTL_MS);
    expect(localStorage.getItem(draftKey(A))).toBeNull();
  });
  it("sign-out clears drafts and nothing else", () => {
    localStorage.setItem("tripcraft-theme", "dark");
    saveTripDraft(A, d, NOW);
    saveTripDraft(B, d, NOW);
    clearTripDrafts();
    expect(localStorage.length).toBe(1);
  });
  it("blocked storage never throws", () => {
    const boom = () => { throw new Error("blocked"); };
    vi.stubGlobal("localStorage", { getItem: boom, setItem: boom, removeItem: boom, key: boom, get length(): number { return boom(); } });
    expect(() => { saveTripDraft(A, d); saveTripDraft(A, empty); clearTripDrafts(); purgeTripDrafts(A); }).not.toThrow();
    expect(loadTripDraft(A)).toBeNull();
  });
});
