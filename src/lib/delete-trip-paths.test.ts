import { describe, expect, it } from "vitest";
import { chunks, rowPaths, tripFolders } from "../../supabase/functions/delete-trip/paths";

describe("rowPaths", () => {
  it("takes every uploader's file once, and skips link documents", () => {
    expect(
      rowPaths([
        { storage_path: "owner/t/1.pdf", uploaded_by: "owner" },
        { storage_path: "member/t/passport.jpg", uploaded_by: "member" },
        { storage_path: "owner/t/1.pdf", uploaded_by: "owner" },
        { storage_path: null, uploaded_by: "owner" },
      ]),
    ).toEqual(["owner/t/1.pdf", "member/t/passport.jpg"]);
  });

  it("never follows a row into someone else's folder", () => {
    expect(
      rowPaths([
        { storage_path: "victim/t/passport.jpg", uploaded_by: "member" },
        { storage_path: "victim/t/passport.jpg", uploaded_by: null },
      ]),
    ).toEqual([]);
  });
});

describe("tripFolders", () => {
  it("covers the owner even with no rows, and each uploader once", () => {
    expect(tripFolders("owner", "t", [])).toEqual(["owner/t"]);
    expect(
      tripFolders("owner", "t", [
        { storage_path: null, uploaded_by: "member" },
        { storage_path: null, uploaded_by: "member" },
        { storage_path: null, uploaded_by: "owner" },
      ]),
    ).toEqual(["owner/t", "member/t"]);
  });
});

describe("chunks", () => {
  it("splits without losing the tail", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
