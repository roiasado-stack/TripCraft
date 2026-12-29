import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { can } from "@/lib/permissions";
import { roleOnScreen } from "@/lib/agent-plan";
import { joinPushLanding } from "@/lib/join-requests";
import { CalendarDays, CheckSquare, FileText, Home, MapPinned } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import type { Participant, SharedTripPayload, Trip, TripRole } from "@/lib/types";
import { Button, FullSpinner } from "@/components/ui";
import { ShareSheet } from "@/components/ShareSheet";
import { BreakUiToggle } from "@/components/BreakUiToggle";
import { cn } from "@/lib/utils";

export type TripContext = {
  trip: Trip;
  /** Caller's role on this trip — gate controls with `can()` from @/lib/permissions. */
  role: TripRole;
  participants: Participant[];
  /** The owner's agency, only while its banner is on (036); shown on the home screen. */
  agency: SharedTripPayload["agency"];
  reloadParticipants: () => Promise<void>;
  /** Re-read the trip row after writing to it (e.g. the hero photo). */
  reloadTrip: () => Promise<void>;
  openShare: () => void;
};

export function useTrip() {
  return useOutletContext<TripContext>();
}

const TABS = [
  { to: "", icon: Home, label: "בית", end: true },
  { to: "itinerary", icon: CalendarDays, label: "מסלול", end: false },
  { to: "suggestions", icon: MapPinned, label: "מומלצים", end: false },
  { to: "documents", icon: FileText, label: "מסמכים", end: false },
  { to: "checklist", icon: CheckSquare, label: "צ'קליסט", end: false },
];

export default function TripLayout() {
  const { tripId } = useParams();
  const navigate = useNavigate();
  const { user, isAnonymous, isAgent, rolesReady, rolesError } = useAuth();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [role, setRole] = useState<TripRole | null>(null);
  // The trip belongs to an agent whose pilot ended without a subscription (034): read-only for everyone.
  const [locked, setLocked] = useState(false);
  // `role` is what the screens may edit with; the share sheet needs who the user really is.
  const [realRole, setRealRole] = useState<TripRole | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [agency, setAgency] = useState<SharedTripPayload["agency"]>(null);
  const [state, setState] = useState<"loading" | "ready" | "notfound">("loading");
  const [shareOpen, setShareOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();

  // The trip currently on screen. A reload that finishes after the user moved to
  // another trip (e.g. right after "duplicate") must not swap the old one back in.
  const currentTripId = useRef(tripId);
  currentTripId.current = tripId;
  const reloadTrip = async () => {
    const id = tripId;
    if (!id) return;
    const { data } = await supabase.from("trips").select("*").eq("id", id).maybeSingle();
    if (data && currentTripId.current === id) setTrip(data as Trip);
  };

  const reloadParticipants = async () => {
    if (!tripId) return;
    const { data } = await supabase.from("participants").select("*").eq("trip_id", tripId).order("created_at");
    setParticipants((data as Participant[]) ?? []);
  };

  useEffect(() => {
    (async () => {
      if (!tripId || !user) return;
      // RLS returns the trip to its owner and active members only (migration
      // 015); the role decides which controls each screen shows.
      const [{ data, error }, { data: tripRole }, { data: tripLocked }, { data: tripAgency }] = await Promise.all([
        supabase.from("trips").select("*").eq("id", tripId).maybeSingle(),
        supabase.rpc("trip_role", { _trip_id: tripId }),
        supabase.rpc("trip_locked", { _trip_id: tripId }),
        supabase.rpc("trip_agency_banner", { _trip_id: tripId }),
      ]);
      if (error || !data || !tripRole) {
        setState("notfound");
        return;
      }
      setTrip(data as Trip);
      setLocked(tripLocked === true);
      setAgency((tripAgency as SharedTripPayload["agency"]) ?? null);
      setRealRole(tripRole as TripRole);
      setRole(roleOnScreen(tripRole as TripRole, tripLocked === true));
      await reloadParticipants();
      setState("ready");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, user]);

  // A join-request push opens /trip/<id>?members=1: show the owner the members
  // sheet once, then drop the param so a reload or back doesn't reopen it.
  // An agent who owns the trip goes to the requests screen instead.
  useEffect(() => {
    // trip.id check: coming from another trip, role is still that trip's until the reload lands.
    if (state !== "ready" || trip?.id !== tripId || searchParams.get("members") !== "1") return;
    // Roles arrive a beat after the session. If they failed to load, nobody is treated as an agent.
    if (!rolesReady && !rolesError) return;
    const landing = joinPushLanding(can(role, "manage"), isAgent);
    if (landing === "agent_requests") {
      navigate("/agency/requests", { replace: true });
      return;
    }
    if (landing === "members_sheet") setShareOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("members");
    setSearchParams(next, { replace: true });
  }, [state, trip?.id, tripId, role, rolesReady, rolesError, isAgent, navigate, searchParams, setSearchParams]);

  if (state === "loading") return <FullSpinner label="טוען את הטיול…" />;
  if (state === "notfound" || !trip || !role)
    return (
      <div className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="text-5xl">🧭</div>
        <h2 className="text-lg font-bold">הטיול לא נמצא</h2>
        <p className="text-sm text-muted-foreground">ייתכן שנמחק או שאין לך גישה אליו.</p>
        <Button onClick={() => navigate("/")}>חזרה לטיולים</Button>
      </div>
    );

  const ctx: TripContext = {
    trip,
    role,
    participants,
    agency,
    reloadParticipants,
    reloadTrip,
    openShare: () => setShareOpen(true),
  };

  return (
    <div className="mx-auto min-h-screen max-w-lg pb-24">
      {isAnonymous && (
        // Scrolls away with the page: the trip header pins to the top instead.
        <div className="bg-sun px-4 py-2 text-center text-xs font-semibold text-sun-foreground">
          מצב דמו: זה עותק אישי שלכם, ואפשר לשנות בו הכול. הוא יימחק אוטומטית אחרי 7 ימים.
        </div>
      )}
      {locked && (
        <div className="bg-muted px-4 py-2 text-center text-xs font-semibold text-foreground">
          הטיול פתוח לקריאה בלבד. לשינויים, פנו לסוכן הנסיעות.
        </div>
      )}
      <Outlet context={ctx} />
      {import.meta.env.MODE === "localstack" && <BreakUiToggle />}

      <ShareSheet
        trip={trip}
        role={realRole ?? role}
        locked={locked}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        onChange={(patch) => setTrip((t) => (t ? { ...t, ...patch } : t))}
      />

      <nav className="material safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-separator">
        <div className="mx-auto flex max-w-lg items-stretch justify-around px-1 pt-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <NavLink
                key={t.to}
                to={t.to}
                end={t.end}
                className="flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 py-1"
              >
                {({ isActive }) => (
                  <span
                    className={cn(
                      "flex flex-col items-center gap-0.5 transition-colors",
                      isActive ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    <Icon className="size-6" strokeWidth={isActive ? 2.25 : 1.75} />
                    <span className={cn("text-[11px]", isActive ? "font-semibold" : "font-medium")}>{t.label}</span>
                  </span>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
