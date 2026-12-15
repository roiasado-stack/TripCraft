/**
 * delete-trip — deletes a trip together with its files (Supabase Edge Function, Deno).
 *
 * Deleting the row alone cascades the `documents` rows but leaves passports and
 * vouchers in the trip-docs bucket. The browser can't clean that up: members'
 * files sit under their own folders, and a storage policy that let the owner
 * remove them would also let the owner read their private documents. So the
 * service role does it here, and nothing about who can read a file changes.
 *
 * Body:
 *   { tripId }          owner only: remove the trip's files, then the trip.
 *   { account: true }   remove the files of every trip the caller owns, then
 *                       delete_my_account() — in one call, so members' files
 *                       aren't wiped on their own while the trips stay.
 *
 * Files go first: if removing them fails, the trip stays and can be retried.
 *
 * Deploy BEFORE the site that calls it:  supabase functions deploy delete-trip
 */

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { readJsonCapped } from "../_shared/body-limit.ts";
import {
  type DocFileRow,
  UUID_RE,
  chunks,
  extraFolders,
  filesToRemove,
  rowPaths,
  tripFolders,
  uploaderOf,
} from "./paths.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BUCKET = "trip-docs";
const PAGE = 1000;
// Members write documents rows and files, so both are bounded: past the cap the
// rest is left behind (and logged) rather than making the trip undeletable.
const MAX_ROWS = 20_000;
const MAX_FILES = 10_000;
const PARALLEL = 10;

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

async function readPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data as T[]));
    if ((data as T[]).length < PAGE) return out;
  }
  console.warn("delete-trip: row cap reached");
  return out;
}

/** The files directly in a folder, as full paths. */
async function listFiles(admin: SupabaseClient, folder: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; offset < MAX_FILES; offset += PAGE) {
    const { data, error } = await admin.storage.from(BUCKET).list(folder, { limit: PAGE, offset });
    if (error) throw error;
    for (const f of data ?? []) if (f.id) out.push(`${folder}/${f.name}`);
    if ((data ?? []).length < PAGE) return out;
  }
  console.warn("delete-trip: file cap reached", folder);
  return out;
}

async function inBatches<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const part of chunks(items, PARALLEL)) out.push(...(await Promise.all(part.map(fn))));
  return out;
}

/** Removes every file of these trips, all owned by `ownerId`. Throws on any failure. */
async function removeTripFiles(admin: SupabaseClient, ownerId: string, tripIds: string[]): Promise<void> {
  const going = new Set(tripIds);
  const folders = new Set<string>();
  const referenced = new Set<string>();

  await inBatches(tripIds, async (tripId) => {
    const rows = await readPages<DocFileRow>((from, to) =>
      admin.from("documents").select("storage_path, uploaded_by").eq("trip_id", tripId).order("id").range(from, to),
    );
    const members = await readPages<{ user_id: string }>((from, to) =>
      admin.from("trip_members").select("user_id").eq("trip_id", tripId).order("user_id").range(from, to),
    );
    for (const f of tripFolders(ownerId, tripId, members.map((m) => m.user_id), rows)) folders.add(f);
    for (const p of rowPaths(rows)) referenced.add(p);
  });

  for (const f of extraFolders(folders, referenced)) folders.add(f);

  const listed = (await inBatches([...folders], (folder) => listFiles(admin, folder))).flat();
  const paths = filesToRemove(listed, going, referenced);

  // A file that a trip which is staying also points at must survive. Matched
  // here and not with .in("storage_path", …): long names overflow the URL.
  const keep = new Set<string>();
  await inBatches([...new Set(paths.map(uploaderOf))], async (uploader) => {
    const rows = await readPages<{ storage_path: string | null; trip_id: string }>((from, to) =>
      admin.from("documents").select("storage_path, trip_id").eq("uploaded_by", uploader).order("id").range(from, to),
    );
    for (const r of rows) if (r.storage_path && !going.has(r.trip_id)) keep.add(r.storage_path);
  });

  for (const part of chunks(paths.filter((p) => !keep.has(p)), 100)) {
    const { error } = await admin.storage.from(BUCKET).remove(part);
    if (error) throw error;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json(500, { error: "not_configured" });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json(401, { error: "unauthorized" });
  const asCaller = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: auth } = await asCaller.auth.getUser();
  if (!auth?.user) return json(401, { error: "unauthorized" });
  const userId = auth.user.id;

  const read = await readJsonCapped(req, 1024);
  if (!read.ok) return json(read.error === "request_too_large" ? 413 : 400, { error: read.error });
  const body = (read.value ?? {}) as { tripId?: unknown; account?: unknown };

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  try {
    if (body.account === true) {
      const trips = await readPages<{ id: string }>((from, to) =>
        admin.from("trips").select("id").eq("user_id", userId).order("id").range(from, to),
      );
      await removeTripFiles(admin, userId, trips.map((t) => t.id));
      const { error } = await asCaller.rpc("delete_my_account");
      if (error) throw error;
      return json(200, { ok: true });
    }

    const tripId = body.tripId;
    if (typeof tripId !== "string" || !UUID_RE.test(tripId)) return json(400, { error: "invalid" });

    // Ownership is checked before anything is touched: the service role below ignores RLS.
    const { data: trip, error: tripErr } = await admin
      .from("trips").select("id").eq("id", tripId).eq("user_id", userId).maybeSingle();
    if (tripErr) throw tripErr;
    if (!trip) return json(403, { error: "forbidden" });

    await removeTripFiles(admin, userId, [tripId]);

    // As the caller, so RLS has the last word on the delete itself.
    const { data: deleted, error: delErr } = await asCaller.from("trips").delete().eq("id", tripId).select("id");
    if (delErr) throw delErr;
    if (!deleted?.length) return json(403, { error: "forbidden" });
    return json(200, { ok: true });
  } catch (e) {
    console.error("delete-trip failed", e);
    return json(500, { error: "delete_failed" });
  }
});
