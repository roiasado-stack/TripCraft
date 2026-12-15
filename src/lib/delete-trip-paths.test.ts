import { describe, expect, it } from "vitest";
import {
  MAX_EXTRA_FOLDERS,
  chunks,
  extraFolders,
  filesToRemove,
  rowPaths,
  tripFolders,
} from "../../supabase/functions/delete-trip/paths";

const uid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const OWNER = uid(1);
const MEMBER = uid(2);
const VICTIM = uid(3);
const TRIP = uid(10);
const OTHER = uid(11);

describe("rowPaths", () => {
  it("takes every uploader's file once, and skips link documents", () => {
    expect(
      rowPaths([
        { storage_path: `${OWNER}/${TRIP}/1.pdf`, uploaded_by: OWNER },
        { storage_path: `${MEMBER}/${TRIP}/passport.jpg`, uploaded_by: MEMBER },
        { storage_path: `${OWNER}/${TRIP}/1.pdf`, uploaded_by: OWNER },
        { storage_path: null, uploaded_by: OWNER },
      ]),
    ).toEqual([`${OWNER}/${TRIP}/1.pdf`, `${MEMBER}/${TRIP}/passport.jpg`]);
  });

  it("never follows a row into someone else's folder", () => {
    expect(
      rowPaths([
        { storage_path: `${VICTIM}/${TRIP}/passport.jpg`, uploaded_by: MEMBER },
        { storage_path: `${VICTIM}/${TRIP}/passport.jpg`, uploaded_by: null },
      ]),
    ).toEqual([]);
  });

  it("drops anything that is not <uploader>/<trip>/<file>", () => {
    for (const storage_path of [
      `${MEMBER}/../${VICTIM}/passport.jpg`,
      `${MEMBER}/${TRIP}/../../x`,
      `${MEMBER}//passport.jpg`,
      `/${MEMBER}/${TRIP}/a.pdf`,
      `${MEMBER}/not-a-trip/a.pdf`,
      `${MEMBER}/${TRIP}`,
    ]) {
      expect(rowPaths([{ storage_path, uploaded_by: MEMBER }])).toEqual([]);
    }
  });

  it("keeps quotes, commas, brackets and very long names: nothing puts them in a URL", () => {
    const rows = [`a"b.pdf`, "a,b.pdf", "a(b).pdf", ...Array.from({ length: 60 }, (_, i) => `${i}-${"x".repeat(150)}`)]
      .map((name) => ({ storage_path: `${MEMBER}/${TRIP}/${name}`, uploaded_by: MEMBER }));
    expect(rowPaths(rows)).toHaveLength(63);
    expect(tripFolders(OWNER, TRIP, [], rows)).toEqual([`${OWNER}/${TRIP}`, `${MEMBER}/${TRIP}`]);
  });
});

describe("tripFolders", () => {
  it("covers the owner and every member even with no rows", () => {
    expect(tripFolders(OWNER, TRIP, [], [])).toEqual([`${OWNER}/${TRIP}`]);
    expect(tripFolders(OWNER, TRIP, [MEMBER, OWNER], [])).toEqual([`${OWNER}/${TRIP}`, `${MEMBER}/${TRIP}`]);
  });

  it("adds uploaders who are no longer members", () => {
    expect(
      tripFolders(OWNER, TRIP, [], [{ storage_path: `${MEMBER}/${OTHER}/moved.pdf`, uploaded_by: MEMBER }]),
    ).toEqual([`${OWNER}/${TRIP}`, `${MEMBER}/${TRIP}`]);
  });
});

describe("extraFolders", () => {
  it("follows a moved document, once, and skips folders already listed", () => {
    expect(
      extraFolders(new Set([`${MEMBER}/${TRIP}`]), [
        `${MEMBER}/${TRIP}/a.pdf`,
        `${MEMBER}/${OTHER}/moved.pdf`,
        `${MEMBER}/${OTHER}/moved2.pdf`,
      ]),
    ).toEqual([`${MEMBER}/${OTHER}`]);
  });

  it("caps the folders a member can add with rows", () => {
    const paths = Array.from({ length: 20_000 }, (_, i) => `${MEMBER}/${uid(100_000 + i)}/x`);
    expect(extraFolders(new Set(), paths)).toHaveLength(MAX_EXTRA_FOLDERS);
  });
});

describe("filesToRemove", () => {
  it("empties the deleted trip's folders, and takes only referenced files elsewhere", () => {
    const orphan = `${MEMBER}/${TRIP}/orphan.pdf`;
    const moved = `${MEMBER}/${OTHER}/moved.pdf`;
    expect(filesToRemove([orphan, moved, `${MEMBER}/${OTHER}/stays.pdf`, orphan], new Set([TRIP]), new Set([moved])))
      .toEqual([orphan, moved]);
  });

  it("never invents a file that was not listed", () => {
    expect(filesToRemove([], new Set([TRIP]), new Set([`${MEMBER}/${TRIP}/gone.pdf`]))).toEqual([]);
  });
});

describe("chunks", () => {
  it("splits without losing the tail", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
