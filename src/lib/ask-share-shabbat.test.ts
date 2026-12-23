import { afterEach, describe, expect, it, vi } from "vitest";
import { shabbatTimes, type ShabbatInfo } from "../../supabase/functions/ask/kosher";
import { shareShabbatVerdict, tooWideForTimes } from "../../supabase/functions/ask/share-shabbat";

const info = (days: ShabbatInfo["days"]): ShabbatInfo => ({ tzid: "Europe/Rome", days, source_label: "", source_url: "" });
const friday = { date: "2026-12-18", candles: "16:21", havdalah: null, holiday: null, restricted: false };
const saturday = { date: "2026-12-19", candles: null, havdalah: "17:31", holiday: null, restricted: true };
const rome = { kind: "city", span_km: 70, label: "Roma, Italia" };
const base = { startDate: "2026-12-17", endDate: "2026-12-20", point: rome, shabbat: info([friday, saturday]) };

describe("shareShabbatVerdict", () => {
  it("publishes only the known fields of each day", () => {
    const extra = { ...friday, participant: "SECRET" } as typeof friday;
    expect(shareShabbatVerdict({ ...base, shabbat: info([extra]) })).toEqual({ ok: true, days: [{ ...friday, holiday_en: null }] });
  });

  it("says why there is nothing to publish, never a success", () => {
    const reason = (patch: Partial<typeof base> | Record<string, unknown>) => {
      const v = shareShabbatVerdict({ ...base, ...patch } as Parameters<typeof shareShabbatVerdict>[0]);
      return v.ok ? "ok" : v.reason;
    };
    expect(reason({ startDate: null })).toBe("no_dates");
    expect(reason({ endDate: null })).toBe("no_dates");
    expect(reason({ point: null })).toBe("no_place");
    expect(reason({ shabbat: null })).toBe("no_times"); // Hebcal down
    expect(reason({ shabbat: info([]) })).toBe("no_shabbat"); // Sunday to Thursday
    expect(reason({ shabbat: info([{ ...saturday, havdalah: null }]) })).toBe("no_times"); // no sunset
    expect(reason({ point: { kind: "country", span_km: 1700, label: "Italia" } })).toBe("too_wide");
    // Jerusalem by coordinates: 16:21 instead of the local 16:01 (Hebcal, 25.12.2026).
    expect(reason({ shabbat: { ...info([friday]), tzid: "Asia/Jerusalem" } })).toBe("israel");
    expect(reason({ startDate: "2026-12-01", endDate: "2027-01-29" })).toBe("ok"); // 60 days
    expect(reason({ startDate: "2026-12-01", endDate: "2027-01-30" })).toBe("too_long");
  });
});

describe("tooWideForTimes", () => {
  it("refuses a big country or state, whose middle is nowhere near the traveller", () => {
    expect(tooWideForTimes({ kind: "country", span_km: 1700, label: "Italia" })).toBe(true); // איטליה
    expect(tooWideForTimes({ kind: "state", span_km: 900, label: "Texas, United States" })).toBe(true);
    // What Nominatim answers for אונטריו: the same kind and size as Tokyo below.
    expect(tooWideForTimes({ kind: "province", span_km: 2248, label: "Ontario, Canada" })).toBe(true);
    expect(tooWideForTimes({ kind: "county", span_km: 300, label: "Somewhere" })).toBe(true);
  });
  it("accepts cities, however wide, small countries and Tokyo (a 'province' with far islands)", () => {
    expect(tooWideForTimes(rome)).toBe(false);
    expect(tooWideForTimes({ kind: "city", span_km: 288, label: "北京市, 中国" })).toBe(false); // בייג'ינג
    expect(tooWideForTimes({ kind: "country", span_km: 111, label: "Malta" })).toBe(false); // מלטה
    expect(tooWideForTimes({ kind: "province", span_km: 2498, label: "東京都, 日本" })).toBe(false); // טוקיו
  });
});

describe("shabbatTimes: the English holiday name", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("comes with the Hebrew one", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        location: { tzid: "Europe/Rome" },
        items: [
          { date: "2027-04-21T19:39:00+02:00", category: "candles", title: "Candle lighting: 7:39pm", hebrew: "הדלקת נרות" },
          { date: "2027-04-22", category: "holiday", yomtov: true, title: "Pesach I", hebrew: "פסח א׳" },
        ],
      }));
    const res = await shabbatTimes(null, 41.89, 12.48, "2027-04-21", "2027-04-22");
    expect(res?.days).toEqual([
      { date: "2027-04-21", candles: "19:39", havdalah: null, holiday: null, restricted: false },
      { date: "2027-04-22", candles: null, havdalah: null, holiday: "פסח א׳", holiday_en: "Pesach I", restricted: true },
    ]);
  });
});
