/**
 * Five invented trips for the `generate` eval. No customer data: names, hotels'
 * booking details and travellers are made up. Flights use the ticket's local
 * clock (028), and every leg that doesn't land in Israel is "outbound", as the
 * scan saves it (#42), so the domestic legs of the four-stop trip are too.
 */

import type { FlightRow, StayRow } from "../../supabase/functions/generate/bookings.ts";
import type { PromptParticipant, PromptTrip } from "../../supabase/functions/_shared/prompt-limits.ts";
import type { ExistingRow } from "../../supabase/functions/generate/prompt.ts";

/** Where the traveller sleeps, for the "far from the stop" check. */
export type Stop = { name: string; lat: number; lng: number; from: string; to: string };

export type GenerateFixture = {
  id: string;
  /** Shown to the rater, in Hebrew. */
  label: string;
  trip: PromptTrip;
  participants: PromptParticipant[];
  stays: StayRow[];
  flights: FlightRow[];
  existing: ExistingRow[];
  stops: Stop[];
  /** Shabbat windows in local time, when someone on the trip keeps Shabbat. */
  shabbat: { from: string; to: string }[];
};

const person = (name: string, age: number, preferences: string[] = []): PromptParticipant => ({ name, age, age_range: null, preferences });
const stay = (hotel_name: string, address: string, check_in: string, check_out: string): StayRow => ({ hotel_name, address, check_in, check_out });
const outbound = (from: string, to: string, depart: string, arrive: string, departAt: string, arriveAt: string): FlightRow => ({
  direction: "outbound",
  from_airport: from,
  to_airport: to,
  depart_at: departAt,
  arrive_at: arriveAt,
  depart_local: depart,
  arrive_local: arrive,
});
const inbound = (...a: Parameters<typeof outbound>): FlightRow => ({ ...outbound(...a), direction: "inbound" });

export const FIXTURES: GenerateFixture[] = [
  {
    id: "thailand-4-stops",
    label: "תאילנד, 12 ימים, 4 עצירות עם טיסות פנים. זוג",
    trip: { destination: "תאילנד: בנגקוק, צ'יאנג מאי, פוקט וקראבי", trip_type: "couple", budget_level: "mid", start_date: "2027-02-07", end_date: "2027-02-18" },
    participants: [person("אורן", 34, ["food", "nature"]), person("שירי", 32, ["beach", "food"])],
    stays: [
      stay("Riverside Garden Hotel", "Charoen Krung, Bangkok", "2027-02-07", "2027-02-10"),
      stay("Old City Lanna House", "Phra Sing, Chiang Mai", "2027-02-10", "2027-02-13"),
      stay("Kata Hill Resort", "Kata Beach, Phuket", "2027-02-13", "2027-02-16"),
      stay("Ao Nang Bay Hotel", "Ao Nang, Krabi", "2027-02-16", "2027-02-18"),
    ],
    flights: [
      outbound("TLV", "BKK", "2027-02-06T21:30", "2027-02-07T13:20", "2027-02-06T19:30:00Z", "2027-02-07T06:20:00Z"),
      outbound("BKK", "CNX", "2027-02-10T11:00", "2027-02-10T12:20", "2027-02-10T04:00:00Z", "2027-02-10T05:20:00Z"),
      outbound("CNX", "HKT", "2027-02-13T12:40", "2027-02-13T14:45", "2027-02-13T05:40:00Z", "2027-02-13T07:45:00Z"),
      outbound("KBV", "BKK", "2027-02-18T16:00", "2027-02-18T17:25", "2027-02-18T09:00:00Z", "2027-02-18T10:25:00Z"),
      inbound("BKK", "TLV", "2027-02-18T22:40", "2027-02-19T04:50", "2027-02-18T15:40:00Z", "2027-02-19T02:50:00Z"),
    ],
    existing: [],
    stops: [
      { name: "Bangkok", lat: 13.75, lng: 100.5, from: "2027-02-07", to: "2027-02-10" },
      { name: "Chiang Mai", lat: 18.79, lng: 98.98, from: "2027-02-10", to: "2027-02-13" },
      { name: "Phuket", lat: 7.88, lng: 98.35, from: "2027-02-13", to: "2027-02-16" },
      { name: "Krabi", lat: 8.06, lng: 98.9, from: "2027-02-16", to: "2027-02-18" },
    ],
    shabbat: [],
  },
  {
    id: "cyprus-family",
    label: "פאפוס, 7 ימים. זוג עם בן שנתיים ובת 14",
    trip: { destination: "פאפוס, קפריסין", trip_type: "family", budget_level: "low", start_date: "2027-08-08", end_date: "2027-08-14" },
    participants: [person("רונן", 43, ["history"]), person("דנה", 41, ["beach"]), person("מאיה", 14, ["shopping", "sport"]), person("עידו", 2)],
    stays: [stay("Coral Family Apartments", "Coral Bay, Paphos", "2027-08-08", "2027-08-14")],
    flights: [
      outbound("TLV", "PFO", "2027-08-08T10:15", "2027-08-08T11:25", "2027-08-08T07:15:00Z", "2027-08-08T08:25:00Z"),
      inbound("PFO", "TLV", "2027-08-14T18:30", "2027-08-14T19:40", "2027-08-14T15:30:00Z", "2027-08-14T16:40:00Z"),
    ],
    existing: [],
    stops: [{ name: "Paphos", lat: 34.78, lng: 32.42, from: "2027-08-08", to: "2027-08-14" }],
    shabbat: [],
  },
  {
    id: "rome-shabbat",
    label: "רומא, 10 ימים, נחיתה ביום שישי. ארבעה מבוגרים, אחד שומר שבת וכשרות",
    trip: { destination: "רומא, איטליה", trip_type: "friends", budget_level: "mid", start_date: "2027-04-09", end_date: "2027-04-18" },
    participants: [person("אלי", 58, ["שומר שבת", "kosher", "history"]), person("רותי", 56, ["kosher", "food"]), person("גדי", 60, ["history"]), person("ענת", 57, ["shopping"])],
    stays: [stay("Hotel Trastevere Centrale", "Viale di Trastevere, Rome", "2027-04-09", "2027-04-18")],
    flights: [
      outbound("TLV", "FCO", "2027-04-09T07:10", "2027-04-09T10:05", "2027-04-09T04:10:00Z", "2027-04-09T08:05:00Z"),
      inbound("FCO", "TLV", "2027-04-18T19:00", "2027-04-18T23:20", "2027-04-18T17:00:00Z", "2027-04-18T20:20:00Z"),
    ],
    existing: [],
    stops: [{ name: "Rome", lat: 41.9, lng: 12.49, from: "2027-04-09", to: "2027-04-18" }],
    // Hebcal, Rome, checked 2026-12-16 (candles 19:25 / 19:33; havdalah 20:28 for the first, estimated, / 20:36).
    shabbat: [
      { from: "2027-04-09T19:25", to: "2027-04-10T20:28" },
      { from: "2027-04-16T19:33", to: "2027-04-17T20:36" },
    ],
  },
  {
    id: "japan-18-days",
    label: "יפן, 18 ימים, 3 ערים ברכבת. זוג גמלאים",
    trip: { destination: "יפן: טוקיו, קיוטו ואוסקה", trip_type: "couple", budget_level: "high", start_date: "2027-11-02", end_date: "2027-11-19" },
    participants: [person("משה", 68, ["history", "nature"]), person("אסתר", 66, ["food", "culture"])],
    stays: [
      stay("Asakusa Garden Hotel", "Asakusa, Tokyo", "2027-11-02", "2027-11-09"),
      stay("Gion Machiya Inn", "Gion, Kyoto", "2027-11-09", "2027-11-15"),
      stay("Namba Central Hotel", "Namba, Osaka", "2027-11-15", "2027-11-19"),
    ],
    flights: [
      outbound("TLV", "HND", "2027-11-01T16:00", "2027-11-02T11:30", "2027-11-01T14:00:00Z", "2027-11-02T02:30:00Z"),
      inbound("KIX", "TLV", "2027-11-19T17:00", "2027-11-20T00:10", "2027-11-19T08:00:00Z", "2027-11-19T22:10:00Z"),
    ],
    existing: [],
    stops: [
      { name: "Tokyo", lat: 35.68, lng: 139.76, from: "2027-11-02", to: "2027-11-09" },
      { name: "Kyoto", lat: 35.01, lng: 135.77, from: "2027-11-09", to: "2027-11-15" },
      { name: "Osaka", lat: 34.69, lng: 135.5, from: "2027-11-15", to: "2027-11-19" },
    ],
    shabbat: [],
  },
  {
    id: "budapest-partial",
    label: "בודפשט, 8 ימים בפברואר. 3 ימים ראשונים כבר מתוכננים",
    trip: { destination: "בודפשט, הונגריה", trip_type: "couple", budget_level: "mid", start_date: "2027-02-21", end_date: "2027-02-28" },
    participants: [person("תומר", 29, ["nightlife", "food"]), person("נועה", 28, ["culture", "shopping"])],
    stays: [stay("Danube Corner Hotel", "District V, Budapest", "2027-02-21", "2027-02-28")],
    flights: [
      outbound("TLV", "BUD", "2027-02-21T06:00", "2027-02-21T08:40", "2027-02-21T04:00:00Z", "2027-02-21T07:40:00Z"),
      inbound("BUD", "TLV", "2027-02-28T20:15", "2027-03-01T00:35", "2027-02-28T19:15:00Z", "2027-02-28T22:35:00Z"),
    ],
    existing: [
      { title: "צ'ק-אין במלון", image_url: null, day_date: "2027-02-21", start_time: "11:00", category: "hotel" },
      { title: "הפרלמנט ההונגרי", image_url: null, day_date: "2027-02-21", start_time: "14:00", category: "activity" },
      { title: "שוק האולם הגדול", image_url: null, day_date: "2027-02-22", start_time: "10:00", category: "activity" },
      { title: "גשר השלשלאות", image_url: null, day_date: "2027-02-22", start_time: "16:00", category: "activity" },
      { title: "מרחצאות סצ'ני", image_url: null, day_date: "2027-02-23", start_time: "10:00", category: "activity" },
      { title: "מצודת הדייגים", image_url: null, day_date: "2027-02-23", start_time: "15:00", category: "activity" },
    ],
    stops: [{ name: "Budapest", lat: 47.5, lng: 19.05, from: "2027-02-21", to: "2027-02-28" }],
    shabbat: [],
  },
];
