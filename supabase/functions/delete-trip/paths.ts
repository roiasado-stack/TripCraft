/**
 * Which trip-docs files may go when a trip is deleted. Pure, unit-tested from
 * src/lib/delete-trip-paths.test.ts.
 */

export interface DocFileRow {
  storage_path: string | null;
  uploaded_by: string | null;
}

/**
 * The files the trip's own rows point at. A row counts only when the path sits
 * in its uploader's folder (migration 015's rule, repeated here because the
 * function deletes with the service role and rows older than 015 were never
 * checked). Link documents have no path.
 */
export function rowPaths(rows: DocFileRow[]): string[] {
  const paths = rows
    .filter((r) => r.storage_path && r.uploaded_by && r.storage_path.split("/")[0] === r.uploaded_by)
    .map((r) => r.storage_path as string);
  return [...new Set(paths)];
}

/**
 * The folders to sweep for files with no row left (an upload whose insert
 * failed): the owner's folder for this trip, and that of everyone who has a
 * document on it.
 */
export function tripFolders(ownerId: string, tripId: string, rows: DocFileRow[]): string[] {
  const users = [ownerId, ...rows.map((r) => r.uploaded_by).filter((u): u is string => !!u)];
  return [...new Set(users)].map((u) => `${u}/${tripId}`);
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
