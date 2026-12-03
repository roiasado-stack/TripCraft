import { describe, expect, it } from "vitest";
import { mapSettledWithLimit } from "./concurrency";

describe("mapSettledWithLimit", () => {
  it("never has more than `limit` calls in flight, and keeps the order", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapSettledWithLimit([5, 1, 4, 2, 3], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(out.map((r) => (r.status === "fulfilled" ? r.value : null))).toEqual([50, 10, 40, 20, 30]);
  });

  it("reports a failure in place instead of rejecting", async () => {
    const out = await mapSettledWithLimit([1, 2], 2, async (n) => {
      if (n === 2) throw new Error("boom");
      return n;
    });
    expect(out[0]).toEqual({ status: "fulfilled", value: 1 });
    expect(out[1].status).toBe("rejected");
  });

  it("handles an empty list and a silly limit", async () => {
    expect(await mapSettledWithLimit([], 2, async (n: number) => n)).toEqual([]);
    const out = await mapSettledWithLimit([1, 2, 3], 0, async (n) => n);
    expect(out.every((r) => r.status === "fulfilled")).toBe(true);
  });
});
