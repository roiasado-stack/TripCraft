import { describe, expect, it, vi } from "vitest";
import { aiBlocked, isBadTripId } from "../../supabase/functions/_shared/agent-blocked";

const client = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
const TRIP = "10000000-0000-0000-0000-000000000001";

describe("aiBlocked", () => {
  it("blocks only on a clear yes", async () => {
    expect(await aiBlocked(client(true), TRIP)).toBe(true);
    expect(await aiBlocked(client(false), TRIP)).toBe(false);
    expect(await aiBlocked(client(null), TRIP)).toBe(false);
  });
  it("still checks the caller when no trip is named", async () => {
    for (const id of [undefined, null]) {
      const c = client(true);
      expect(await aiBlocked(c, id)).toBe(true);
      expect(c.rpc).toHaveBeenCalledWith("my_ai_blocked", { p_trip_id: null });
    }
  });
});

it("refuses a trip id Postgres would accept but the check would miss", () => {
  for (const id of [TRIP.replaceAll("-", ""), `{${TRIP}}`, ` ${TRIP}`, "", "x", 7, {}]) expect(isBadTripId(id)).toBe(true);
  for (const id of [TRIP, undefined, null]) expect(isBadTripId(id)).toBe(false);
});
