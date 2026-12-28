import type { SharedTripPayload } from "@/lib/types";

/*
 * The made-up trip behind /sample-trip. Same shape as a real client page (get_shared_trip), so
 * SharedTripView renders it exactly as an agency's client would see it.
 *
 * Rules for editing it:
 *  - The agency, the hotel and the flight times are invented and say so. No real company's name,
 *    no flight number, no recommendation, no kosher certificate: nothing here was checked with a business.
 *  - Landmarks are real public places. The Shabbat time is Hebcal's candle lighting for Rome on
 *    25 June 2027 (18 minutes before sunset); a new date needs a new time.
 *  - No flight lands or leaves near Shabbat or a holiday. sample-trip.test.ts checks what it can.
 */

export const SAMPLE_TRIP_HREF = "/sample-trip";
export const SAMPLE_DOCUMENT_HREF = "/sample-trip/document";
export const SAMPLE_AGENCY_LOGO = "/demo/sample-agency-logo.svg";

export const SAMPLE_TRIP: SharedTripPayload = {
  trip: {
    id: "sample",
    title: "רומא, זוג + 2 ילדים",
    destination: "רומא, איטליה",
    start_date: "2027-06-24",
    end_date: "2027-06-28",
    cover_emoji: "🇮🇹",
    guide_name: null,
    guide_phone: null,
    photos_album_url: null,
    image_url:
      "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c7/Rom_%28IT%29%2C_Kolosseum_--_2024_--_0610.jpg/960px-Rom_%28IT%29%2C_Kolosseum_--_2024_--_0610.jpg",
  },
  agency: { name: "סוכנות לדוגמה", color: null, logo_path: null },
  flights: [
    {
      id: "out",
      from_airport: "TLV",
      to_airport: "FCO",
      airline: "טיסה לדוגמה",
      flight_number: null,
      depart_at: null,
      depart_local: "2027-06-24T08:00:00",
      arrive_local: "2027-06-24T11:00:00",
    },
    {
      id: "back",
      from_airport: "FCO",
      to_airport: "TLV",
      airline: "טיסה לדוגמה",
      flight_number: null,
      depart_at: null,
      depart_local: "2027-06-28T17:00:00",
      arrive_local: "2027-06-28T21:30:00",
    },
  ],
  stays: [
    {
      id: "hotel",
      hotel_name: "Hotel Esempio Roma",
      address: "ליד תחנת טרמיני, רומא (מלון לדוגמה)",
      check_in: "2027-06-24",
      check_out: "2027-06-28",
      map_url: "https://www.google.com/maps/search/?api=1&query=Roma%20Termini",
    },
  ],
  transfers: [
    { id: "transfer", kind: "transfer", provider: "הסעה לדוגמה", pickup_local: "2027-06-24T12:00:00", return_local: null },
  ],
  itinerary: [
    item("1a", "2027-06-24", "14:00", "צ׳ק-אין במלון", "Hotel Esempio Roma, חדר משפחתי", "hotel"),
    item("1b", "2027-06-24", "17:00", "פיאצה נבונה והפנתיאון", "סיבוב רגלי רגוע אחרי הטיסה", "activity", "Piazza Navona, Roma"),
    item("2a", "2027-06-25", "09:30", "הקולוסיאום", "להגיע לפי השעה שבכרטיס הכניסה", "activity", "Colosseo, Roma"),
    item("2b", "2027-06-25", "13:30", "ארוחת צהריים ברובע היהודי", "מסעדה כשרה, בדקו שעות פתיחה ותעודה", "food", "Portico d'Ottavia, Roma"),
    item("2c", "2027-06-25", "20:31", "כניסת שבת ברומא", "הדלקת נרות לפי Hebcal", "free"),
    item("3a", "2027-06-26", null, "שבת", "יום רגוע בלי נסיעות", "free"),
    item("4a", "2027-06-27", "10:00", "גני וילה בורגזה", "שטח ירוק גדול, מתאים לילדים", "activity", "Villa Borghese, Roma"),
    item("4b", "2027-06-27", "18:00", "מזרקת טרווי", "ומשם ברגל למדרגות הספרדיות", "activity", "Fontana di Trevi, Roma"),
    item("5a", "2027-06-28", "11:00", "צ׳ק-אאוט", "אפשר להשאיר מזוודות בקבלה", "hotel"),
    item("5b", "2027-06-28", "14:00", "יציאה לשדה התעופה", "שלוש שעות לפני הטיסה", "transport"),
  ],
  suggestions: [],
  updates: [],
};

function item(
  id: string,
  day_date: string,
  start_time: string | null,
  title: string,
  description: string,
  category: string,
  location: string | null = null,
): SharedTripPayload["itinerary"][number] {
  return { id, day_date, start_time, title, description, category, location, map_url: null };
}
