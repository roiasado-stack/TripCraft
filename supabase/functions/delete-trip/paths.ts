/**
 * Which trip-docs folders go when a trip is deleted. Pure, unit-tested from
 * src/lib/delete-trip-paths.test.ts.
 *
 * Every upload lands in `<uploader>/<trip>/<file>` (uploadTripDocument), so a
 * trip's files are found from who was on it. `documents.storage_path` is written
 * by users and is never read here: with no length limit and any text after the
 * first segment, it could make a trip and its owner's account undeletable.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const UUID_RE = new RegExp(`^${UUID}$`, "i");

/**
 * The folders to list for a trip: the owner's, and that of every member and of
 * everyone who has a document row on it (they may have left since).
 */
export function tripFolders(ownerId: string, tripId: string, userIds: (string | null)[]): string[] {
  const users = [ownerId, ...userIds].filter((u): u is string => !!u && UUID_RE.test(u));
  return [...new Set(users)].map((u) => `${u}/${tripId}`);
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
