/**
 * Which trip-docs files may go when a trip is deleted. Pure, unit-tested from
 * src/lib/delete-trip-paths.test.ts.
 *
 * `documents.storage_path` is written by users, so it is never sent to Storage
 * or put in a query URL: it only picks which folders to list and which listed
 * files count. What gets removed is always a name Storage itself returned.
 */

export interface DocFileRow {
  storage_path: string | null;
  uploaded_by: string | null;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const UUID_RE = new RegExp(`^${UUID}$`, "i");
/** `<uploader>/<trip>/<file>`, the only shape uploadTripDocument writes. */
const FILE_RE = new RegExp(`^(${UUID})/(${UUID})/([^/]+)$`, "i");

export const uploaderOf = (path: string) => path.split("/")[0];
/** How many folders outside `<someone>/<trip>` one call will follow rows into. */
export const MAX_EXTRA_FOLDERS = 50;
const tripOfFolder = (path: string) => path.split("/")[1];
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/**
 * The files the trip's own rows point at. A row counts only when the path sits
 * in its uploader's folder (migration 015's rule, repeated here because the
 * function deletes with the service role and rows older than 015 were never
 * checked). Link documents have no path.
 */
export function rowPaths(rows: DocFileRow[]): string[] {
  const paths = rows
    .filter((r) => r.storage_path && r.uploaded_by && FILE_RE.exec(r.storage_path)?.[1] === r.uploaded_by)
    .map((r) => r.storage_path as string);
  return [...new Set(paths)];
}

/**
 * The folders to list for a trip: the owner's, every member's and uploader's
 * folder for this trip, which catches uploads that never got a row.
 */
export function tripFolders(ownerId: string, tripId: string, memberIds: string[], rows: DocFileRow[]): string[] {
  const users = [ownerId, ...memberIds, ...rows.map((r) => r.uploaded_by ?? "")].filter((u) => UUID_RE.test(u));
  return [...new Set(users)].map((u) => `${u}/${tripId}`);
}

/**
 * Folders that rows point into beyond those (a document moved between trips).
 * Capped: a member writes rows freely, and each folder is a Storage call.
 */
export function extraFolders(known: Set<string>, referenced: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const path of referenced) {
    if (out.size >= MAX_EXTRA_FOLDERS) break;
    const folder = folderOf(path);
    if (!known.has(folder)) out.add(folder);
  }
  return [...out];
}

/**
 * Of the listed files: everything in a folder of a trip being deleted, plus
 * elsewhere only what those trips' rows point at.
 */
export function filesToRemove(listed: string[], going: Set<string>, referenced: Set<string>): string[] {
  return [...new Set(listed)].filter((p) => going.has(tripOfFolder(p)) || referenced.has(p));
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
