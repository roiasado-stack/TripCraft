# Scan length limit + request size cap (approvals #78, backlog #148)

Approved by Roi 2026-12-03 ("מאושר"). Follow-up to #72 (PR #76, merged to agent-chat 2026-12-03),
from the eng-security findings on PR #76.

## Goal
1. Voucher and passport scans get the same Anthropic token-count length check that `agenda` has
   (#72), so a hostile or huge PDF can't burn the shared daily AI cap through the scan route.
   Real vouchers can be long (multi-segment family e-tickets), so their limit is higher.
2. Every Edge Function that parses a JSON body refuses an oversized request **before** `req.json()`,
   so a giant body can't crash the worker and strand a cost hold until UTC midnight.

## Non-goals
- No server-side PDF parsing (rejected in #48/#72: unsafe on hostile files).
- No change to the daily caps, prices, models, the public share page, or `/privacy`
  (no new data flow — the counter call already exists for `agenda`).
- No DB migration.

## Phase 1 (single phase)
- Generalise `supabase/functions/generate/agenda-length.ts` into a per-kind limit (keep it pure and
  unit-tested; keep the agenda behaviour and its tests unchanged). Suggested limits, implementer may
  tune with a reason in the code comment: `agenda` 60k (unchanged), `voucher` ~90k, `passports` ~40k.
- In `generate/index.ts`, run the count before the paid call for `voucher` and `passports` when a PDF
  is present, exactly like `agenda`: fail closed (`length_check_failed`), `too_long`, `file_unreadable`;
  the cost hold becomes a zero-cost error row; no model call on refusal.
- Request size cap: a small shared helper (e.g. `supabase/functions/_shared/`) that rejects with 413
  when `Content-Length` is over the limit and also enforces the limit while reading the stream (a
  missing or lying `Content-Length` must not bypass it). Limit per function derived from what the
  client can legitimately send (check `src/` upload limits and base64 overhead); apply in `generate`,
  `ask` and `demo-request`. The check runs before any cost hold is taken.
- Client: `src/lib/ai.ts` / the scan UI show a Hebrew message for `too_long` on vouchers and passports
  ("הקובץ ארוך מדי — נסו לפצל אותו או לצלם רק את העמודים הרלוונטיים") and for 413.
- Unit tests in `src/lib` for the per-kind verdict and the size helper's pure logic.

### Acceptance criteria
1. `npm run check` green.
2. Unit tests: voucher over its limit → `too_long`; passports over its limit → `too_long`; agenda tests
   unchanged and passing; counter 5xx/timeout → `length_check_failed` for each kind.
3. A body over the cap gets 413 without `req.json()` being called and without a cost hold row
   (reviewer confirms by reading the code path; test for the pure part).
4. A normal 2-page voucher PDF and a passport photo still scan (verifier, local, if an API key is
   available; otherwise state that it was not run, as in #72).
5. Ordinary-user check: the change applies to every user the same way; nothing is agent-only.

Touches: Edge Functions `generate`, `ask`, `demo-request`; `src/lib/ai.ts`, scan UI. Roles: all.
Production steps (Roi only): merge, release with the queue, deploy `generate`, `ask`, `demo-request`.

## Phase 2 — cost hold that matches real cost (Roi approved 2026-12-03, in chat: "fix in the same PR")
From eng-security's FAIL on phase 1 (pre-existing, but it defeats goal 1).

- **Race:** in `generate`, insert the caller's cost hold *before* `overDailyCap`, so concurrent requests
  see each other's holds. Over the cap → delete the hold, 429 (existing over-cap response/message).
  Apply to every kind that takes a hold, not only scans. Same ordering in `ask` if it has the same
  check-then-insert pattern.
- **Realistic hold:** after `refuseIfTooLong` passes, raise the hold to
  `input_tokens × input price + max output tokens × output price` for that call, then re-run
  `overDailyCap` before the paid call; over → zero-cost error row, 429. Photo-only scans (no count)
  hold the worst case for their image count + max output (≈ $0.20 for 8 images) instead of $0.03.
  Prices: reuse the constants the function already uses for `costUsd`; no new hardcoded duplicates.
- **Refusal loop:** a user with more than 5 length refusals (`too_long` / `file_unreadable`) in the last
  10 minutes gets 429 before the counter is called (count their own `agent_runs` rows server-side with
  the service client; no new RPC, no migration).
- **Paid call timeout:** `AbortSignal.timeout(~120s)` on the paid Anthropic calls in `generate`; on
  timeout the existing error path turns the hold into a $0 row.
- **Memory:** `generate` body cap 32 → 24 MiB (8×20 MiB can never fit Anthropic anyway; keep the
  client-fit test honest), release `chunks` after concatenation in `readJsonCapped`.
- Out of scope (separate item): `notify` uncapped `req.text()`.

### Acceptance criteria
1. `npm run check` green; pure logic (hold estimate, refusal-window decision) unit-tested in `src/lib`.
2. Reviewer confirms by reading: hold inserted before the cap check on every path; every refusal /
   error / timeout path ends in a $0 row or a deleted hold (no stranded hold); agenda/voucher/passports
   success paths still log the real cost.
3. A normal user's first scans of the day are not refused by the bigger hold (the hold is released to
   the real cost when the call finishes).

## Phase 3 — bound every prompt, fail closed on holds (Roi approved 2026-12-03, in chat: "yes, same PR")
From eng-security's second FAIL (pre-existing; same class: hold far below real cost, on `ask` and the
non-scan `generate` kinds).

- **Clamp request-supplied prompt text on the server** (pure helper in `_shared/`, unit-tested in `src/lib`):
  `generate` suggestions/itinerary/checklist — `trip.destination`, `trip_type`, `budget_level` ≤ ~200 chars;
  participants ≤ 30, name ≤ 120, preferences ≤ 10 × 50. A non-scan `generate` body over 64 KiB → 413.
- **`ask`:** `message` > 4,000 chars → 400 `message_too_long` (Hebrew: "ההודעה ארוכה מדי — עד 4,000 תווים");
  each replayed history turn truncated to 4,000 chars; `ASK_MAX_BODY_BYTES` 1 MiB → 128 KiB. Client: the
  ask input gets `maxLength={4000}` and a counter near the limit (Hebrew, RTL, logical utilities).
  Optionally size the ask hold as `MAX_TOOL_ITERATIONS × (estimated input × input price + 2000 × output price)`
  — only if it doesn't refuse a normal user's ordinary chat day; say which you chose.
- **Deadline from request start:** a per-request deadline (start + ~145 s); paid-call timeout =
  `min(140 s, deadline − now)`; under ~60 s left → 503 before any paid call (the hold becomes $0). Fix the
  comment that over-claimed.
- **Fail closed on holds:** no hold row (insert failed / no service client) → 503, no paid call. A failed
  raise in `guardScan` → $0 row, 503. `ownHold` passed to the caps = the value actually stored.
- **Log cost before post-processing:** where a success path does work between reading `usage` and
  `logRun` (voucher post-processing, itinerary inserts), log the real cost right after `usage` is read.
- **DB tests:** append eng-security's cases to `supabase/tests/16_private_ai_pool.sql` (pending holds
  count in every cap; users can't delete/shrink holds or erase refusal rows; demo pool counts a demo hold).
- Accept + document (code comment): the refusal limiter is per account and fails open; it only spares the
  free counter.

### Acceptance criteria
1. `npm run check` and `npm run test:db` green.
2. Unit tests: oversized destination / participants / ask message are clamped or refused before any hold.
3. Reviewer: every paid call has a hold row first, or doesn't happen; no path logs an un-held paid call.
4. A normal chat message (a few hundred chars) and a normal suggestions call behave exactly as before.

### Accepted exception (reviewer, round 3)
`ask`'s `kosherLookup` destination translate (haiku, `max_tokens` 40, 8 s timeout, only for a Hebrew
destination, cached) runs without a hold row. Worst case well under $0.001 per call; documented here
rather than held. Short photo-title / geocode calls: `max_tokens` 1,500 (thinking needs room), hold
≈ $0.017; the "מובילים" photo fan-out runs two at a time so a demo visitor isn't refused by their own burst.
