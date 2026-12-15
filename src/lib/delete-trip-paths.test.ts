import { describe, expect, it } from "vitest";
import { chunks, tripFolders } from "../../supabase/functions/delete-trip/paths";

const uid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const OWNER = uid(1);
const MEMBER = uid(2);
const TRIP = uid(10);

describe("tripFolders", () => {
  it("covers the owner even with nobody else on the trip", () => {
    expect(tripFolders(OWNER, TRIP, [])).toEqual([`${OWNER}/${TRIP}`]);
  });

  it("lists each member or uploader once, always inside this trip's folder", () => {
    expect(tripFolders(OWNER, TRIP, [MEMBER, OWNER, MEMBER, null])).toEqual([`${OWNER}/${TRIP}`, `${MEMBER}/${TRIP}`]);
  });

  it("ignores anything that is not a user id", () => {
    expect(tripFolders(OWNER, TRIP, ["", "..", `${MEMBER}/..`])).toEqual([`${OWNER}/${TRIP}`]);
  });
});

describe("chunks", () => {
  it("splits without losing the tail", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
