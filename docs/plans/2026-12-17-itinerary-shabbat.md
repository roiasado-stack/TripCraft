# #127: AI itinerary that keeps Shabbat, no "כשר" without a source (approved by Roi 2026-12-16)

**Goal:** when someone on the trip keeps Shabbat, the AI itinerary schedules nothing forbidden between
candle lighting and havdalah, and never calls a place kosher without a source. Background:
`business/product/shabbat-kosher-demo-check-2026-12-11.md`; the #83 eval found 16–21 Shabbat items on a
Rome trip landing Friday (target 0) and invented kosher meals ("ארוחה כשרה בגטו").

**Who keeps Shabbat:** a participant with the "כשר" preference. The app has no other observance field, and
the same signal already turns on the candle-lighting row and the "⚠ בשבת" marker (ItineraryTab). A separate
"שומר שבת" preference would be a product change. Not in this PR (open question for Roi).

**Non-goals:** feeding the verified knowledge layer (Rome/Cyprus/Batumi) into the itinerary prompt, so
nothing in an itinerary is ever "verified kosher" yet; the landing-page claims card #127 mentions
("ארוחת ערב כשרה", "מתאים לשומרי שבת"), which go to a follow-up; running the paid eval (needs Roi's approval).

**One phase, Edge Function `generate` only. No migration, no policy, no share page, no `/privacy` change**
(the only new outbound data is the trip's dates and coordinates to Hebcal, which `ask` already sends for the
same trip, through the same cache).

1. `generate/shabbat.ts` (pure): `keepsShabbat`, `shabbatConflict` (moved from ItineraryTab, which now
   imports it, so the screen and the server agree), prompt lines, the row check, kosher-claim neutralizer.
2. `generate/shabbat-lookup.ts`: the trip's Shabbat times through `ask/kosher.ts` (`geocodeDestination` +
   `shabbatTimes`, same `kosher_cache`), capped at 10 s. No times → estimate: Friday from 15:00, all Saturday.
3. `index.ts`: for an observant trip only, the itinerary prompt gets each planned day's window + the kosher
   rule; after the model answers, rows inside the window that are travel / paid / shopping / eating out are
   dropped, and kosher claims become "לבדוק כשרות" (itinerary and suggestions). Diagnostics go into the
   existing `agent_runs.error_message` line.

Acceptance:
1. A trip with no kosher participant: no lookup, the prompt is byte-for-byte the old one, rows unchanged.
2. Kosher participant + Friday/Saturday in the planned days: the prompt names candle lighting and havdalah
   per day in local time, and the Shabbat rules.
3. A generated museum / taxi / restaurant row inside Shabbat is not saved; a prayer, a prepaid Shabbat meal,
   a walk, rest, and anything after havdalah are saved.
4. "ארוחה כשרה בגטו" is saved as "ארוחה בגטו" with "לבדוק כשרות…" in the description.
5. Geocode or Hebcal down: the plan uses the estimate, never fails the run.

**Release:** `supabase functions deploy generate` (it now bundles `ask/kosher.ts`). No secrets, no SQL.
