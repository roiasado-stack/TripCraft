// An agent whose pilot ended without a subscription gets no AI (migration 034):
// not for themselves, not for a member of one of their trips, and not for a
// document scan, which names no trip and so never reaches the role check.

/** The app shows its own message for this code (src/lib/ai.ts). */
export const AGENT_BLOCKED_ERROR = "agent_pilot_ended";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Asked with the caller's own login. A trip id that isn't a UUID is dropped, or it would make the
 * query fail and skip the check on the caller. If the check itself fails the request goes on: this
 * is a billing rule, and the role checks and cost caps that follow still apply.
 */
export async function aiBlocked(client: RpcClient, tripId: unknown): Promise<boolean> {
  const { data, error } = await client.rpc("my_ai_blocked", {
    p_trip_id: typeof tripId === "string" && UUID.test(tripId) ? tripId : null,
  });
  if (error) console.error("my_ai_blocked failed", error);
  return data === true;
}
