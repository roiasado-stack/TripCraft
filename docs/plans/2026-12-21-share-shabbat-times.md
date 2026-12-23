# Shabbat times on the shared trip page (approvals #135, approved by Roi 2026-12-16)

Goal: whoever controls sharing can switch on "להציג זמני שבת" and the public page `/share/:slug` then shows
candle lighting / havdalah / yom tov on the trip's days. Today they exist only inside the app.

Non-goals: kosher places on the page; automatic switching on; changing how times are computed.

## Phase 1 (the only one): DB + `ask` + web
Constraints
1. Off by default, for every existing and new trip. A manual switch, never derived from a participant being
   Shabbat-observant: anyone with the link would learn that. The page and payload must not hint at participants,
   and an "off" trip's payload must not reveal that times exist.
2. Only someone who may control sharing today may flip it (same authority as `is_shared`, enforced in the DB).
3. Anonymous visitors never trigger a Hebcal/Nominatim/AI call, and get data only through `get_shared_trip`.
4. Times come from the server, never from client-written JSON. Suggested: `ask`'s shabbat lookup stores its result
   with the service role in a small table (RLS on, no client access) keyed by trip, with the destination and dates it
   was computed for. `get_shared_trip` returns it only when the switch is on AND those still match the trip.
   Stale times must never be shown. A better design is fine if it keeps 1-5; explain it in the report.
5. Switching on fetches the times first; if none can be found, say so in Hebrew and don't claim success. If the
   destination/dates changed since, the sheet must let the owner refresh.
6. The page: same look as ItineraryTab's (times per day, holiday name), source credit (Hebcal, CC BY 4.0),
   "חישוב אוטומטי, יש לבדוק מול לוח מקומי", which place the times are for, and English under `?lang=en`
   (`share-english.ts`). Printed PDF too. Multi-stop trip: the times are for the trip's one destination; the
   page must say which, so a reader in another city isn't misled.
7. New numbered migration (never edit old ones), idempotent, ends with a zero-row check, keeps everything else in
   `get_shared_trip` identical to its latest definition (032). Old payload (web deployed before migration) must not crash.
8. Tests in `supabase/tests`: off = absent, on = present, stale = absent, unshared = null, who can and can't flip it
   (each role + demo user), no client read/write on the new table, ordinary (non-agent) trip and a cloned showcase.
9. `/privacy`: one line, since what a link holder can see changes.

Acceptance (verifier, phone width 375, local Supabase)
- Owner: switch on, open the page signed out: Friday shows candle lighting, Saturday havdalah. Switch off: gone.
- Change trip dates: page shows no old times. Viewer/participant/editor: no switch unless they control sharing today.
- `?lang=en` in English. A trip without Shabbat in its dates behaves sensibly. No horizontal scroll, no console errors.

Production, by Roi: migration → `ask` deploy → web.
