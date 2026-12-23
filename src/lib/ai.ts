import { supabase } from "./supabase";
import type { AgentCard, KosherLookup, Participant, PendingAction, Trip } from "./types";
import {
  type DayWindow,
  FATAL,
  dayWindows,
  fillEmptyDays,
  itineraryCalls,
  missingDaysText,
  runItineraryWindows,
  windowProgressLabel,
} from "./itinerary-windows";
import type { FlightRow } from "../../supabase/functions/generate/bookings";
import { daysBetween } from "./trip-options";

export type TuneOption = "more_kids" | "calmer" | "cheaper" | "more_active";

export type GenerateKind = "suggestions" | "itinerary" | "checklist";

/**
 * Translates a `functions.invoke()` failure into our own error vocabulary.
 *
 * supabase-js hides the real cause behind two wrappers, and neither message
 * mentions the status: a function that isn't deployed (or is unreachable)
 * throws `FunctionsFetchError` — "Failed to send a request to the Edge
 * Function" — while any non-2xx becomes `FunctionsHttpError` — "Edge Function
 * returned a non-2xx status code" — carrying the real Response on `.context`.
 * Matching on the message alone silently collapses every case into "unknown",
 * which is what used to happen here.
 */
export async function mapInvokeError(error: unknown): Promise<string> {
  const e = error as { name?: string; message?: string; context?: Response };
  const msg = (e?.message ?? "").toLowerCase();

  if (
    e?.name === "FunctionsFetchError" ||
    msg.includes("failed to send a request") ||
    msg.includes("failed to fetch")
  )
    return "not_deployed";

  const status = e?.context?.status;
  if (status === 404) return "not_deployed";

  // Our own functions answer with { error: "..." } — prefer that over the wrapper.
  if (e?.context && typeof e.context.clone === "function") {
    try {
      const body = (await e.context.clone().json()) as { error?: unknown };
      if (typeof body?.error === "string") return body.error;
    } catch {
      // Non-JSON body (a platform error page, say) — fall through.
    }
  }
  if (status === 401 || status === 403) return "forbidden";
  // Over a function's body cap (#78) without our JSON body (a platform 413).
  if (status === 413) return "request_too_large";
  return e?.message || "unknown";
}

/**
 * The Hebrew message a user sees for one of mapInvokeError's codes. AI is an
 * extra, so every outage message says the rest of the trip still works;
 * `fallback` covers the action-specific failures (nothing recognized etc.).
 */
export function aiErrorMessage(error: string | undefined, fallback: string): string {
  switch (error) {
    case "daily_cap_reached":
      return "מכסת ה-AI להיום נוצלה. אפשר לנסות שוב מחר — כל שאר הטיול עובד כרגיל.";
    // An agent's own monthly budget (migration 022): "try tomorrow" would be wrong.
    case "monthly_cap_reached":
      return "מכסת ה-AI החודשית של החשבון נוצלה. פנו אלינו להגדלה — כל שאר הטיול עובד כרגיל.";
    case "not_deployed":
    case "llm_failed":
    // The usage row couldn't be written, or too little time was left (#78): no AI call was made.
    case "hold_failed":
    case "deadline":
      return "ה-AI לא זמין כרגע. כל שאר הטיול עובד כרגיל — נסו שוב מאוחר יותר.";
    // Itinerary import length limit (#72), measured by Anthropic's token counter.
    case "too_long":
      return "הקובץ ארוך מדי (בערך יותר מ-20 עמודים). פצלו אותו לשני קבצים והעלו כל אחד בנפרד.";
    case "file_unreadable":
      return "לא הצלחנו לקרוא את הקובץ. שמרו אותו מחדש כ-PDF או העלו תמונה של העמודים.";
    // A format the model can't read (#147): trying again would fail the same way.
    case "unsupported_file":
      return "את הקובץ הזה אי אפשר לקרוא (למשל Word, RTF או תמונת HEIC). שמרו אותו כ-PDF או צלמו מסך, והעלו שוב.";
    case "length_check_failed":
      return "לא הצלחנו לבדוק את אורך הקובץ. נסו שוב בעוד רגע.";
    // A question over ASK_MAX_MESSAGE_CHARS (#78).
    case "message_too_long":
      return "ההודעה ארוכה מדי — עד 4,000 תווים";
    // Over the function's request size cap (#78): 413.
    case "request_too_large":
      return "הקובץ או ההודעה גדולים מדי. קצרו אותם ונסו שוב.";
    case "demo_not_allowed":
      return "האפשרות הזו לא זמינה במצב הדגמה. הירשמו כדי להשתמש בה.";
    case "forbidden":
    case "unauthorized":
      return "אין לך הרשאה לעשות את זה בטיול הזה.";
    default:
      return fallback;
  }
}

/** A voucher or passport scan refused for its length (#78) or size: the file must shrink. */
export const SCAN_TOO_LONG_MESSAGE = "הקובץ ארוך מדי — נסו לפצל אותו או לצלם רק את העמודים הרלוונטיים";

/**
 * aiErrorMessage for the voucher and passport scans. Their files are often a
 * phone photo or a few pages of e-tickets, so a refusal asks for a split or
 * for just the relevant pages, not the itinerary import's "about 20 pages".
 */
export function scanErrorMessage(error: string | undefined, fallback: string): string {
  if (error === "too_long" || error === "request_too_large") return SCAN_TOO_LONG_MESSAGE;
  return aiErrorMessage(error, fallback);
}

export type AiResult = {
  ok: boolean;
  error?: string;
  /** number of rows the edge function inserted */
  inserted?: number;
  /** The call went through but the model's answer added nothing (the function's "no_items"). */
  empty?: boolean;
};

/**
 * Calls the `generate` Supabase Edge Function, which runs the LLM server-side
 * (so the API key stays secret) and writes rows straight into the trip's tables.
 * See supabase/functions/generate/index.ts. `days` limits an itinerary call to
 * those trip days (see generateItinerary).
 */
export async function generateContent(
  trip: Trip,
  participants: Participant[],
  kind: GenerateKind,
  tune?: TuneOption,
  days?: DayWindow | null,
): Promise<AiResult> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: {
        trip_id: trip.id,
        kind,
        ...(days ? { days } : {}),
        tune: tune ?? null,
        trip: {
          destination: trip.destination,
          trip_type: trip.trip_type,
          budget_level: trip.budget_level,
          start_date: trip.start_date,
          end_date: trip.end_date,
        },
        participants: participants.map((p) => ({
          name: p.name,
          age: p.age,
          age_range: p.age_range,
          preferences: p.preferences,
        })),
        // Flight times go into the itinerary prompt on the clock the app shows them in.
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    if (error) return { ok: false, error: await mapInvokeError(error) };
    const res = data as { inserted?: number; error?: string } | null;
    return { ok: true, inserted: res?.inserted ?? 0, empty: res?.error === "no_items" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "unknown" };
  }
}

export type ItineraryResult = {
  /** Every call saved its days (or there was nothing to plan). */
  ok: boolean;
  inserted: number;
  /** Windows that saved nothing; empty when the whole press worked. */
  failed: DayWindow[];
  error?: string;
};

/**
 * The AI itinerary: one call for a trip of up to ITINERARY_WINDOW_DAYS days,
 * otherwise one call per window of days, in order (see itinerary-windows).
 * `plannedDays` are the days that already hold items; `onProgress` gets the
 * Hebrew progress line before each window and `onWindowDone` fires after each,
 * so the screen can show the days saved so far.
 */
export async function generateItinerary(
  trip: Trip,
  participants: Participant[],
  opts: { plannedDays?: Iterable<string>; onProgress?: (label: string) => void; onWindowDone?: () => void } = {},
): Promise<ItineraryResult> {
  const tripDays = trip.start_date && trip.end_date ? daysBetween(trip.start_date, trip.end_date) : [];
  // The function plans only the days between landing and the flight home, on
  // the browser's clock; the windows follow the same days. A short trip needs no flights.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let flights: FlightRow[] = [];
  if (tripDays.length) {
    const { data } = await supabase
      .from("flights")
      .select("direction, from_airport, to_airport, depart_at, arrive_at, depart_local, arrive_local")
      .eq("trip_id", trip.id);
    flights = (data ?? []) as FlightRow[];
  }
  const callWindow = (w: DayWindow) => generateContent(trip, participants, "itinerary", undefined, w);
  const calls = itineraryCalls(trip.start_date, trip.end_date, flights, opts.plannedDays ?? [], timeZone);
  let run: { inserted: number; failed: DayWindow[]; error?: string };
  if (calls.length === 1 && calls[0] === null) {
    const res = await generateContent(trip, participants, "itinerary");
    // A single call that failed keeps its usual message; nothing to top up.
    if (!res.ok || !tripDays.length) return { ok: res.ok, inserted: res.inserted ?? 0, failed: [], error: res.error };
    run = { inserted: res.inserted ?? 0, failed: [] };
  } else {
    run = await runItineraryWindows(
      calls.filter((w): w is DayWindow => w !== null),
      callWindow,
      (w, phase) => {
        if (phase === "start") opts.onProgress?.(windowProgressLabel(w, tripDays.length));
        else opts.onWindowDone?.();
      },
    );
    // A cap or access error: another call would fail the same way.
    if (run.error && FATAL.has(run.error)) return { ok: false, ...run };
  }

  // No in-trip day may end up silently empty: one more call for what's missing.
  const fill = await fillEmptyDays({
    start: trip.start_date,
    end: trip.end_date,
    flights,
    timeZone,
    readPlannedDays: async () => {
      const { data, error } = await supabase.from("itinerary_items").select("day_date").eq("trip_id", trip.id);
      return error ? null : ((data ?? []) as { day_date: string }[]).map((r) => r.day_date);
    },
    call: async (w) => {
      opts.onProgress?.(`משלים ${windowProgressLabel(w, tripDays.length).replace("בונה ", "")}`);
      const res = await callWindow(w);
      opts.onWindowDone?.();
      return res;
    },
  });
  const inserted = run.inserted + fill.inserted;
  // The items couldn't be read back: report what the calls themselves said.
  if (fill.stillEmpty === null) return { ok: run.failed.length === 0, inserted, failed: run.failed, error: run.error };
  const failed = dayWindows(trip.start_date, trip.end_date, fill.stillEmpty);
  return { ok: failed.length === 0, inserted, failed, error: failed.length ? (fill.error ?? run.error) : undefined };
}

/**
 * The error toast after an AI itinerary press that didn't plan every day. A
 * windowed run names the missing days ("המסלול לא נבנה לימים 6–10 (16.3–20.3)")
 * and says the other days were saved; a single call keeps the usual message.
 */
export function itineraryFailureMessage(res: ItineraryResult, tripDays: string[]): string {
  const fallback = "יצירת המסלול נכשלה. נסו שוב.";
  if (!res.failed.length) return aiErrorMessage(res.error, fallback);
  const saved = res.inserted > 0 ? " שאר הימים נשמרו." : "";
  const next = aiErrorMessage(res.error, "אפשר ללחוץ שוב על \"מסלול מוצע עם AI\" כדי להשלים אותם.");
  return `המסלול לא נבנה ל${missingDaysText(res.failed, tripDays)}.${saved} ${next}`;
}

/**
 * Looks up one cover photo for `query` via the `generate` Edge Function's
 * `photo` kind (the exact English Wikipedia article for that place, or none —
 * never a lookalike). Never throws and
 * never surfaces an error toast — a missing photo isn't a failure, it's just
 * `null`, which MediaCard already renders as its brand-gradient fallback.
 */
/**
 * The trip's destination photo (whole destination: city, country, several places).
 * `definite` is true when the answer is final — a photo, or "there is none" — and
 * false for a passing failure (daily cap, API, network), which is worth retrying.
 */
export async function searchDestinationPhoto(
  tripId: string,
  destination: string,
): Promise<{ url: string | null; definite: boolean }> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: { trip_id: tripId, kind: "photo", scope: "destination", query: destination },
    });
    if (error) return { url: null, definite: false };
    const res = data as { ok?: boolean; image_url?: string | null; reason?: string };
    if (!res?.ok) return { url: null, definite: false };
    return { url: res.image_url ?? null, definite: !!res.image_url || res.reason === "none" };
  } catch {
    return { url: null, definite: false };
  }
}

export async function searchPhoto(tripId: string, query: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: { trip_id: tripId, kind: "photo", query },
    });
    if (error) return null;
    const res = data as { ok?: boolean; image_url?: string | null };
    if (!res?.ok) return null;
    return res.image_url ?? null;
  } catch {
    return null;
  }
}

/**
 * Looks up approximate coordinates for `query` via the `generate` Edge
 * Function's `geocode` kind (Nominatim, then a capped Google fallback). Mirrors
 * searchPhoto's exact contract: never throws, never surfaces an error toast
 * — a missing geocode isn't a failure, it's just `null`, which simply means
 * that item won't get a pin on the map.
 */
export async function searchCoordinates(tripId: string, query: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: { trip_id: tripId, kind: "geocode", query },
    });
    if (error) return null;
    const res = data as { ok?: boolean; lat?: number | null; lng?: number | null };
    if (!res?.ok || res.lat == null || res.lng == null) return null;
    return { lat: res.lat, lng: res.lng };
  } catch {
    return null;
  }
}

export type AskTurn = { role: "user" | "assistant"; content: string };

/** Turns of the conversation the `ask` function replays (its MAX_HISTORY). */
export const ASK_MAX_HISTORY = 12;

/** The longest question the agent takes (the function refuses longer: message_too_long). */
export const ASK_MAX_MESSAGE_CHARS = 4000;
/** Each replayed turn is cut to this by the function, so nothing longer is worth sending. */
export const ASK_MAX_TURN_CHARS = 4000;

/**
 * The turns worth sending: the function only reads the last ASK_MAX_HISTORY
 * non-empty ones, each cut to ASK_MAX_TURN_CHARS, and sending more would let a
 * long conversation outgrow the function's request size cap (#78).
 */
export function recentHistory(history: AskTurn[]): AskTurn[] {
  return history
    .filter((t) => t.content?.trim())
    .slice(-ASK_MAX_HISTORY)
    .map((t) => ({ role: t.role, content: t.content.slice(0, ASK_MAX_TURN_CHARS) }));
}

export type AskResult = {
  ok: boolean;
  error?: string;
  answer?: string;
  cards?: AgentCard[];
  pendingActions?: PendingAction[];
};

/**
 * Calls the `ask` Supabase Edge Function — the conversational agent.
 * It answers in Hebrew about this specific trip and may return cards the caller
 * can insert into `suggestions` / `itinerary_items`. The function itself writes
 * nothing; persisting the conversation is the caller's job.
 */
export async function askAgent(trip: Trip, message: string, history: AskTurn[]): Promise<AskResult> {
  try {
    const { data, error } = await supabase.functions.invoke("ask", {
      // The agent quotes times in the zone the app displays them in (the browser's).
      body: {
        trip_id: trip.id,
        message,
        history: recentHistory(history),
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    if (error) return { ok: false, error: await mapInvokeError(error) };
    const res = data as { answer?: string; cards?: AgentCard[]; pendingActions?: PendingAction[] };
    if (!res?.answer) return { ok: false, error: "empty_answer" };
    return { ok: true, answer: res.answer, cards: res.cards ?? [], pendingActions: res.pendingActions ?? [] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "unknown" };
  }
}

/**
 * Confirms and executes one action the agent previously proposed
 * (add_to_itinerary / add_suggestion) — the human-in-the-loop step. Nothing
 * is written until this is called.
 */
export async function confirmAgentAction(trip: Trip, action: PendingAction): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("ask", {
      body: { trip_id: trip.id, confirm_action: action },
    });
    if (error) return { ok: false, error: await mapInvokeError(error) };
    return { ok: (data as { ok?: boolean })?.ok === true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "unknown" };
  }
}

/**
 * Google place ID for a venue (generate kind "place_resolve", migration 017).
 * Returns "" when Google has no match (store it, so we don't ask again) and
 * null when the lookup itself failed or isn't available (demo, no key).
 */
export async function resolvePlaceId(
  tripId: string,
  query: string,
  coords?: { lat: number | null; lng: number | null },
): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: { trip_id: tripId, kind: "place_resolve", query, lat: coords?.lat ?? null, lng: coords?.lng ?? null },
    });
    if (error) return null;
    const id = (data as { place_id?: string | null })?.place_id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

export type PlacePhoto = { url: string; author: { name: string; uri: string } | null; mapsUri: string | null };

/**
 * A fresh Google photo for a stored place ID (generate kind "place_photo").
 * Google's terms forbid storing the photo or its URL, so callers keep it in
 * memory for the session only. Null on any miss — including when the daily
 * Google quota is used up — and the card falls back to its ambience photo.
 */
export async function fetchPlacePhoto(tripId: string, placeId: string): Promise<PlacePhoto | null> {
  try {
    const { data, error } = await supabase.functions.invoke("generate", {
      body: { trip_id: tripId, kind: "place_photo", place_id: placeId },
    });
    if (error) return null;
    const res = data as { url?: string | null; author?: PlacePhoto["author"]; maps_uri?: string | null };
    return res?.url ? { url: res.url, author: res.author ?? null, mapsUri: res.maps_uri ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * Kosher places near the destination and Shabbat / yom tov times for the
 * trip's dates (the `ask` function's `kosher` request — no model call).
 * `shabbatOnly` skips the place search, so it never spends Google quota.
 * Null on any failure; callers then fall back to the live search links.
 */
export async function lookupKosher(
  tripId: string,
  opts: { city?: string; shabbatOnly?: boolean } = {},
): Promise<KosherLookup | null> {
  try {
    const { data, error } = await supabase.functions.invoke("ask", {
      body: { trip_id: tripId, kosher: { city: opts.city ?? "", shabbat_only: opts.shabbatOnly === true } },
    });
    if (error) return null;
    const res = data as (KosherLookup & { ok?: boolean }) | null;
    return res?.ok ? res : null;
  } catch {
    return null;
  }
}

/**
 * Has the server compute the trip's Shabbat / yom tov times and store them for the public
 * page (migration 033). Owner only. The times themselves never pass through the client.
 */
export async function saveShareShabbatTimes(tripId: string): Promise<{ ok: true; place: string | null } | { ok: false; reason: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("ask", {
      body: { trip_id: tripId, kosher: { shabbat_only: true, share: true } },
    });
    if (error) return { ok: false, reason: "failed" };
    const res = data as { saved?: boolean; reason?: string; matched_place?: string | null } | null;
    return res?.saved === true ? { ok: true, place: res.matched_place ?? null } : { ok: false, reason: res?.reason ?? "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** Why there are no times to show (reasons from supabase/functions/ask/share-shabbat.ts). */
export function shareShabbatFailureMessage(reason: string): string {
  switch (reason) {
    case "no_dates":
      return "כדי להציג זמני שבת צריך להוסיף לטיול תאריכי התחלה וסיום.";
    case "no_place":
      return "לא מצאנו את היעד במפה, ולכן אין זמני שבת להציג. נסו לכתוב שם של עיר ביעד הטיול.";
    case "too_wide":
      return "היעד הוא אזור גדול, והזמנים משתנים בתוכו. כדי להציג זמני שבת, כתבו עיר ביעד הטיול.";
    case "too_long":
      return "אפשר להציג זמני שבת בקישור רק לטיול של עד 60 יום.";
    case "israel":
      return "זמני שבת בקישור זמינים כרגע רק לטיולים בחו״ל.";
    case "no_shabbat":
      return "אין שבת או חג בתאריכי הטיול, ולכן אין זמנים להציג.";
    default:
      return "לא הצלחנו למצוא זמני שבת ליעד ולתאריכים האלה. נסו שוב בעוד רגע.";
  }
}
