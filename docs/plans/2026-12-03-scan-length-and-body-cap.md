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
