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
 *   { account: true }   before delete_my_account(): remove the files of every trip
 *                       the caller owns; the trips themselves go with the account.
 *
 * Files go first: if removing them fails, the trip stays and can be retried.
 *
 * Deploy BEFORE the site that calls it:  supabase functions deploy delete-trip
 */

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { readJsonCapped } from "../_shared/body-limit.ts";
import { type DocFileRow, chunks, rowPaths, tripFolders } from "./paths.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BUCKET = "trip-docs";
const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

/** Removes every file of these trips, all owned by `ownerId`. Throws on any failure. */
async function removeTripFiles(admin: SupabaseClient, ownerId: string, tripIds: string[]): Promise<void> {
  const going = new Set(tripIds);
  const paths = new Set<string>();

  for (const tripId of tripIds) {
    const rows: DocFileRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from("documents")
        .select("storage_path, uploaded_by")
        .eq("trip_id", tripId)
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...(data as DocFileRow[]));
      if (data.length < PAGE) break;
    }
    for (const p of rowPaths(rows)) paths.add(p);

    for (const folder of tripFolders(ownerId, tripId, rows)) {
      const { data, error } = await admin.storage.from(BUCKET).list(folder, { limit: PAGE });
      if (error) throw error;
      for (const f of data ?? []) if (f.id) paths.add(`${folder}/${f.name}`);
    }
  }

  // A file that a trip which is staying also points at must survive.
  for (const part of chunks([...paths], 50)) {
    const { data, error } = await admin.from("documents").select("storage_path, trip_id").in("storage_path", part);
    if (error) throw error;
    for (const r of data as { storage_path: string; trip_id: string }[]) {
      if (!going.has(r.trip_id)) paths.delete(r.storage_path);
    }
  }

  for (const part of chunks([...paths], 100)) {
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
      const tripIds: string[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await admin
          .from("trips").select("id").eq("user_id", userId).order("id").range(from, from + PAGE - 1);
        if (error) throw error;
        tripIds.push(...(data as { id: string }[]).map((t) => t.id));
        if (data.length < PAGE) break;
      }
      await removeTripFiles(admin, userId, tripIds);
      return json(200, { ok: true });
    }

    const tripId = body.tripId;
    if (typeof tripId !== "string" || !UUID.test(tripId)) return json(400, { error: "invalid" });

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
