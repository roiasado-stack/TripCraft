/**
 * Hand-written types for the TripCraft Supabase schema.
 * Mirrors supabase/migrations. Kept intentionally lightweight.
 */

export type AppRole = "admin" | "agent" | "traveler";

export interface Profile {
  id: string;
  full_name: string | null;
  agency_name: string | null;
  agency_logo_url: string | null;
  agency_color: string | null;
  /** The large banner on the public page and its slogan (migration 035). */
  agency_banner: boolean;
  agency_slogan: string | null;
  created_at: string;
  updated_at: string;
}

export interface Trip {
  id: string;
  user_id: string;
  title: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  trip_type: string;
  budget_level: string | null;
  notes: string | null;
  cover_emoji: string | null;
  guide_name: string | null;
  guide_phone: string | null;
  is_shared: boolean;
  share_slug: string | null;
  is_template: boolean;
  photos_album_url: string | null;
  image_url: string | null;
  /** Public page offers "try it yourself" (migration 016). Owner-only toggle. */
  is_showcase: boolean;
  /** Set on demo copies: the showcase this trip was cloned from. */
  demo_source_id: string | null;
  /** The "trip for example" (migration 029): one per account, not counted against a
   *  private account's one trip. Set on insert only. */
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

/** A travel agent's customer for a trip (migration 022, `trip_clients`). Trip owner only —
 *  members never see it, and it's never on the public brochure. */
export interface TripClient {
  trip_id: string;
  client_name: string | null;
  client_phone: string | null;
  /** Locks the personal join link to the client's account (migration 024). */
  client_email: string | null;
  /** 'manual' | 'documents' — see IMPORT_SOURCES in @/lib/agency-import (migration 025). */
  source: string;
  /** The agency's own booking/file number, owner-only (migration 025). */
  external_ref: string | null;
  updated_at: string;
}

/** Caller's relationship to a trip, from the trip_role() RPC (migration 015). */
export type TripRole = "owner" | "editor" | "participant" | "viewer";
export type MemberRole = Exclude<TripRole, "owner">;

export interface TripMember {
  id: string;
  trip_id: string;
  user_id: string;
  role: MemberRole;
  status: "pending" | "active" | "removed";
  display_name: string | null;
  /** The agent's client, who manages who joins (migration 024). */
  is_lead: boolean;
  created_at: string;
}

export interface TripInvite {
  id: string;
  trip_id: string;
  role: MemberRole;
  token: string;
  requires_approval: boolean;
  /** Personal single-use link that makes whoever opens it the lead (024). */
  grants_lead: boolean;
  /** When set, only the account with this confirmed email can use the personal link. */
  lead_email: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TripUpdate {
  id: string;
  trip_id: string;
  title: string;
  body: string | null;
  kind: string; // info | warning | urgent
  is_pinned: boolean;
  created_by?: string | null;
  created_at: string;
}

/**
 * What get_shared_trip(slug) returns (migration 013) — exactly the fields
 * /share/:slug renders. Anonymous visitors have no table access at all.
 */
export interface SharedTripPayload {
  trip: Pick<
    Trip,
    "id" | "title" | "destination" | "start_date" | "end_date" | "cover_emoji" | "guide_name" | "guide_phone" | "photos_album_url"
  > & {
    is_showcase?: boolean;
    /** The destination photo — a Wikimedia URL or null (021 filters anything else out). */
    image_url?: string | null;
  };
  /**
   * The owner's branding — only when the owner is an active agent (023), else
   * null. `color` is #rrggbb or null; `logo_path` is the object name
   * (`<owner uuid>/<file>`) of a PNG/JPEG/WebP up to 1 MB in the owner's own
   * agency-logos folder, or null — never a URL; the page builds it with getPublicUrl.
   */
  agency: {
    name: string | null;
    color: string | null;
    logo_path: string | null;
    /** The large banner and its slogan (035); absent from an older database's payload. */
    banner?: boolean;
    slogan?: string | null;
  } | null;
  /** Since 028 also the arrival, the ticket's wall-clock times and the airports' zones (all optional: an old payload lacks them). */
  flights: (Pick<Flight, "id" | "from_airport" | "to_airport" | "airline" | "flight_number" | "depart_at"> &
    Partial<Pick<Flight, "arrive_at" | "depart_local" | "arrive_local" | "from_tz" | "to_tz">>)[];
  stays: Pick<Stay, "id" | "hotel_name" | "address" | "check_in" | "check_out" | "map_url">[];
  /**
   * Since 032 (optional: an old payload lacks it). `kind` is only "transfer" or "car_rental";
   * `provider` is shown as entered, but null when it holds 7+ digits in total or an "@" (a phone or email); `return_local` only for a car rental. Never
   * the pickup / drop-off place, phone, link, booking number or notes.
   */
  transfers?: (Pick<Transfer, "id" | "kind" | "provider"> & Partial<Pick<Transfer, "pickup_local" | "return_local">>)[];
  itinerary: Pick<
    ItineraryItem,
    "id" | "day_date" | "start_time" | "title" | "description" | "category" | "location" | "map_url"
  >[];
  suggestions: Pick<Suggestion, "id" | "kind" | "title" | "description" | "location" | "map_url">[];
  updates: Omit<TripUpdate, "trip_id">[];
}

export interface Participant {
  id: string;
  trip_id: string;
  name: string;
  age: number | null;
  age_range: string | null;
  preferences: string[];
  notes: string | null;
  created_at: string;
}

export interface Flight {
  id: string;
  trip_id: string;
  direction: string; // outbound | inbound
  airline: string | null;
  flight_number: string | null;
  from_airport: string | null;
  to_airport: string | null;
  depart_at: string | null;
  arrive_at: string | null;
  /**
   * The ticket's wall-clock times, "YYYY-MM-DDTHH:MM:SS" with no offset (028). Display these
   * as strings — never through Date in the viewer's zone. depart_at / arrive_at are the true
   * instants, derived from them by the flights_local_times trigger.
   */
  depart_local?: string | null;
  arrive_local?: string | null;
  /** IANA zones of the departure / arrival airports; null = unknown (028). */
  from_tz?: string | null;
  to_tz?: string | null;
  booking_ref: string | null;
  from_terminal: string | null;
  to_terminal: string | null;
  seats: string | null;
  baggage: string | null;
  notes: string | null;
  created_at: string;
}

export interface Stay {
  id: string;
  trip_id: string;
  hotel_name: string;
  address: string | null;
  check_in: string | null;
  check_out: string | null;
  booking_ref: string | null;
  notes: string | null;
  phone: string | null;
  url: string | null;
  map_url: string | null;
  created_at: string;
}

export interface Transfer {
  id: string;
  trip_id: string;
  kind: string; // transfer | car_rental
  provider: string | null;
  pickup_location: string | null;
  dropoff_location: string | null;
  /** Ordering keys only: the transfers_local_times trigger (032) derives them from the locals, read as Israel time. */
  pickup_at: string | null;
  return_at: string | null;
  /**
   * The voucher's wall-clock times, "YYYY-MM-DDTHH:MM:SS" with no offset (032). Display these as
   * strings (`@/lib/transfer-times`) — never through Date in the viewer's zone.
   */
  pickup_local?: string | null;
  return_local?: string | null;
  booking_ref: string | null;
  notes: string | null;
  phone: string | null;
  url: string | null;
  created_at: string;
}

export interface ItineraryItem {
  id: string;
  trip_id: string;
  day_date: string;
  start_time: string | null;
  title: string;
  description: string | null;
  category: string;
  location: string | null;
  map_url: string | null;
  sort_order: number;
  image_url: string | null;
  lat: number | null;
  lng: number | null;
  created_at: string;
}

export interface Suggestion {
  id: string;
  trip_id: string;
  kind: string; // attraction | restaurant | tip | gear
  title: string;
  description: string | null;
  tags: string[];
  age_min: number | null;
  age_max: number | null;
  price_level: string | null;
  liked: boolean;
  location: string | null;
  map_url: string | null;
  image_url: string | null;
  /** Google place ID for a fresh venue photo ('' = looked up, no match). Migration 017. */
  google_place_id?: string | null;
  lat: number | null;
  lng: number | null;
  created_at: string;
}

export interface DocumentRow {
  id: string;
  trip_id: string;
  participant_id: string | null;
  category: string;
  name: string;
  storage_path: string | null;
  external_url: string | null;
  /** "private" = uploader only; "members" = everyone on the trip (migration 015). */
  visibility: "private" | "members";
  uploaded_by: string | null;
  created_at: string;
}

export interface ChecklistItem {
  id: string;
  trip_id: string;
  participant_id: string | null;
  title: string;
  is_done: boolean;
  is_shared: boolean;
  sort_order: number;
  created_by?: string | null;
  created_at: string;
}

export interface UserRole {
  id: string;
  user_id: string;
  role: AppRole;
  created_at: string;
}

export interface UserRoleRow {
  role: AppRole;
}

/** One recommendation the agent returned, which the user can add to the trip. */
export interface AgentCard {
  kind: string; // attraction | restaurant | tip | gear
  title: string;
  description: string | null;
  tags: string[];
  price_level: string | null;
  location: string | null;
}

/** One logged call to the `ask` or `generate` Edge Functions — Monitoring only, admin-read-only. */
export interface AgentRun {
  id: string;
  trip_id: string | null;
  user_id: string;
  kind: string; // ask | generate_suggestions | generate_itinerary | generate_checklist | generate_passports | generate_voucher
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  status: string; // ok | error
  error_message: string | null;
  created_at: string;
}

/** A travel agent's access request and limits (migration 022). The caller's own row,
 *  or every row for an admin; written only through the request/admin RPCs. */
export type AgentStatus = "pending" | "active" | "suspended";
export interface AgentAccount {
  user_id: string;
  status: AgentStatus;
  agency_name: string;
  phone: string | null;
  ai_daily_usd: number;
  ai_monthly_usd: number;
  google_daily: number;
  max_active_trips: number;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
  /** Migration 034: only 'pilot' can be blocked, once pilot_ends_on (the last day, Israel time) has passed. */
  terms: AgentTerms;
  pilot_ends_on: string | null;
}

export type AgentTerms = "pilot" | "paid" | "custom";

/** The caller's own terms, from `my_agent_plan()`; null without an agent account. */
export interface AgentPlan {
  terms: AgentTerms;
  pilot_ends_on: string | null;
  /** The last day a client's link can stay open after an unpaid pilot (a trip that ends sooner closes it sooner). */
  links_until: string | null;
  blocked: boolean;
}

/** One row from `admin_demo_opens()`: opens of the sample trip through one link code. Admin only. */
export interface DemoOpensRow {
  source: string;
  opens: number;
  first_opened_at: string;
  last_opened_at: string;
}

/** One row from `admin_list_agents()` — an account plus its usage. Admin only. */
export interface AgentAccountUsage extends Omit<AgentAccount, "decided_by"> {
  email: string | null;
  ai_today_usd: number;
  ai_month_usd: number;
  google_searches_today: number;
  google_photos_today: number;
  active_trips: number;
  blocked: boolean;
}

export type AgentAttentionFlag = "missing_passports" | "not_joined" | "pending_members" | "no_dates" | "departing_soon";

/** One row from `agent_trip_board()` — a trip the calling agent owns, with its counts. */
export interface AgentTripBoardRow {
  id: string;
  title: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  client_name: string | null;
  client_phone: string | null;
  /** Where the trip came from (trip_clients.source, migration 025); null without a client row. */
  source: string | null;
  /** The agency's own booking/file number (migration 025). */
  external_ref: string | null;
  is_shared: boolean;
  share_slug: string | null;
  image_url: string | null;
  participants_count: number;
  /** Active trip members (joined through an invite link). */
  members_joined: number;
  members_pending: number;
  /** Travellers with at least one 'passport' document (members' private uploads included). */
  passports_count: number;
  documents_count: number;
  /** Flights + stays + transfers. */
  bookings_count: number;
  /** Empty once the trip is over. */
  needs_attention: AgentAttentionFlag[];
}

/** One row from `stale_knowledge_chunks()` — a curated fact overdue for
 *  re-verification. Admin-read-only, same as AgentRun. */
export interface StaleKnowledgeChunk {
  id: string;
  destination: string;
  category: string;
  title: string;
  source_url: string;
  source_verified_on: string;
  days_stale: number;
}

/** One row per platform from `admin_install_metrics(p_days)` (migration 027). Percentages are null when nobody opened. */
export interface InstallMetricsRow {
  platform: "ios" | "android" | "desktop" | "other";
  users_opened: number;
  users_installed: number;
  pct_installed: number | null;
  users_with_push: number;
  pct_push: number | null;
}

/** A tool call the agent proposed but did not execute — shown as an approval
 *  card; the actual write only happens if the user confirms it. */
export interface PendingAction {
  tool: "add_to_itinerary" | "add_suggestion";
  id: string;
  input: Record<string, unknown>;
}

export interface TripChatMessage {
  id: string;
  trip_id: string;
  role: string; // user | assistant
  content: string;
  cards: AgentCard[]; // legacy — pre-tool-use messages only
  pending_actions: PendingAction[];
  created_at: string;
}

/* ----------------------------- Kosher layer ------------------------------ */
// Shapes returned by the `ask` Edge Function's `kosher` request
// (supabase/functions/ask/kosher.ts). Three trust tiers: only "verified"
// may ever be presented as kosher.

export type KosherTier = "verified" | "unverified" | "none";

export interface KosherPlace {
  tier: "verified" | "unverified";
  name: string;
  kind: "restaurant" | "shop" | "synagogue" | "other";
  address: string | null;
  lat: number;
  lng: number;
  distance_km: number;
  source: "osm" | "google";
  source_label: string;
  source_url: string;
  checked_on: string | null;
  maps_url: string;
  osm_diet: "yes" | "only" | null;
}

export interface CuratedKosherItem {
  tier: "verified" | "unverified";
  title: string;
  content: string;
  category: string;
  source_url: string;
  source_verified_on: string;
  /** Ready-made Hebrew tier line, e.g. "מאומת · מקור: … · נבדק 09/2026". */
  label: string;
}

export interface ShabbatDay {
  date: string;
  /** Local "HH:MM" at the destination. */
  candles: string | null;
  havdalah: string | null;
  /** Hebrew yom tov name, if one falls on this date. */
  holiday: string | null;
  /** Shabbat or yom tov — restricted until havdalah. */
  restricted: boolean;
}

export interface ShabbatInfo {
  tzid: string | null;
  days: ShabbatDay[];
  source_label: string;
  source_url: string;
}

export interface KosherLookup {
  place: string;
  point: { lat: number; lng: number; label: string } | null;
  too_wide: boolean;
  curated: CuratedKosherItem[];
  places: KosherPlace[];
  synagogues: KosherPlace[];
  shabbat: ShabbatInfo | null;
  google: "used" | "no_key" | "cap" | "demo" | "failed" | "skipped";
  osm_failed: boolean;
  search_links: { kosher: string; chabad: string };
}
