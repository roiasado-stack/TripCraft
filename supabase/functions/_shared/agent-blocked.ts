// An agent whose pilot ended without a subscription gets no AI (migration 034):
// not for themselves, not for a member of one of their trips, and not for a
// document scan, which names no trip and so never reaches the role check.

/** The app shows its own message for this code (src/lib/ai.ts). */
export const AGENT_BLOCKED_ERROR = "agent_pilot_ended";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A trip id written any other way (no hyphens, in braces) is still the same trip to Postgres, so it
 * would pass the role check while the check below looked only at the caller. Refuse it with a 400.
 */
export function isBadTripId(tripId: unknown): boolean {
  return tripId !== undefined && tripId !== null && !(typeof tripId === "string" && UUID.test(tripId));
}

interface RpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Asked with the caller's own login, after isBadTripId. If the check itself fails the request goes on: this
 * is a billing rule, and the role checks and cost caps that follow still apply.
 */
export async function aiBlocked(client: RpcClient, tripId: unknown): Promise<boolean> {
  const { data, error } = await client.rpc("my_ai_blocked", {
    p_trip_id: tripId ?? null,
  });
  if (error) console.error("my_ai_blocked failed", error);
  return data === true;
}
