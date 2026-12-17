import { afterEach, describe, expect, it, vi } from "vitest";
import { loadShabbatPlan } from "../../supabase/functions/generate/shabbat-lookup";

// A fake kosher_cache: records every write, never has a hit.
function fakeDb() {
  const writes: unknown[] = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
      upsert: async (row: unknown) => {
        writes.push(row);
        return {};
      },
    }),
  };
  return { db, writes };
}

afterEach(() => vi.unstubAllGlobals());

describe("loadShabbatPlan (#127 review: no paid call, no poisoned cache)", () => {
  it("a Hebrew destination Nominatim can't read: estimate, no model call, no cached miss", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(String(url));
      return new Response("[]", { status: 200 });
    });
    const { db, writes } = fakeDb();
    const plan = await loadShabbatPlan(db, "מקום שלא קיים", "2026-12-18", "2026-12-19");
    expect(plan.estimated).toBe(true);
    expect(plan.days.map((d) => d.date)).toEqual(["2026-12-18", "2026-12-19"]);
    expect(urls.every((u) => u.includes("nominatim"))).toBe(true);
    expect(urls.some((u) => u.includes("anthropic"))).toBe(false);
    expect(writes).toEqual([]);
  });

  it("a found destination: Hebcal's real times", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("nominatim")) {
        return Response.json([{ lat: "41.89", lon: "12.48", boundingbox: ["41.8", "42.0", "12.4", "12.6"], display_name: "Roma", addresstype: "city" }]);
      }
      return Response.json({
        location: { tzid: "Europe/Rome" },
        items: [
          { date: "2026-12-18T16:21:00+01:00", category: "candles" },
          { date: "2026-12-19T17:31:00+01:00", category: "havdalah" },
        ],
      });
    });
    const { db } = fakeDb();
    const plan = await loadShabbatPlan(db, "רומא", "2026-12-18", "2026-12-19");
    expect(plan.estimated).toBe(false);
    expect(plan.days).toEqual([
      { date: "2026-12-18", candles: "16:21", havdalah: null, holiday: null, restricted: false },
      { date: "2026-12-19", candles: null, havdalah: "17:31", holiday: null, restricted: true },
    ]);
  });

  it("no trip dates or a network failure: the estimate, never a throw", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("down");
    });
    const { db } = fakeDb();
    expect((await loadShabbatPlan(db, "רומא", "2026-12-18", "2026-12-19")).estimated).toBe(true);
    expect(await loadShabbatPlan(db, "רומא", null, null)).toEqual({ days: [], estimated: true });
  });
});
