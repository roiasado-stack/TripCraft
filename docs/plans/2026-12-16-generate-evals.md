# Quality eval for AI itineraries (approvals #140)

Status: approved by Roi 2026-12-16 (plan and the hard $5 budget, approvals #140).
Route: Straight. Background: `business/research/ai-strategy-2026-12-16/00-summary.md`.

## Goal
Measure `generate` quality today, and decide with evidence whether Haiku 5.5 may build demo itineraries.

## Non-goals
No model, prompt, cap or production change. Nothing to deploy. No Shabbat prompt work (#127), no cost-pool work (#141).

## Phase 1: make the real prompt testable
Move `buildPrompt` and its pure helpers, unchanged, from `supabase/functions/generate/index.ts` to
`generate/prompt.ts`, so the eval uses the live prompt and not a copy.
- Acceptance: the prompt is byte-identical before and after, for all fixtures and all three kinds; `npm run check` green.
- Do it before #127 and #83, which both edit the same function.

## Phase 2: fixtures, checks and a spend guard
`evals/generate/`: five invented trips (no customer data).
1. Four stops with domestic flights (the #42 shape: domestic legs saved as `outbound`)
2. Family with a toddler and a teenager
3. Ten days in Rome, landing on a Friday, one Shabbat-observant traveller
4. 18 days, planned in windows of up to 7 days as the app does
5. A partly planned trip

Hard checks: valid JSON, not cut off; dates inside the trip; no empty day; nothing before landing or after
departure; no duplicates; nothing added to already planned days; never says a place is kosher.
Reported, not gating: activity during Shabbat (the prompt doesn't know Shabbat until #127, so this is its
"before" number), coordinates far from the stop, time, tokens, cost.
Spend guard: before every call, add its worst case; stop if the total could pass $5. SDK retries off.
A failed call counts at its worst case.
- Acceptance: unit tests prove each check fails on a bad itinerary and that the guard stops before $5; a dry run costs $0.

## Phase 3: run and decide
- Itinerary: 5 trips x 3 runs x 3 models (Sonnet 5 = today, Sonnet 5.5, Haiku 5.5). Estimate: $3.5.
- Suggestions: 5 trips x 1 run x 3 models. Estimate: $0.6.
- Total about $4, hard stop at $5. Comparison runs go first, so a stop still leaves usable pairs.
- Roi rates 10 blind pairs (Haiku vs today's Sonnet 5), random order, about 40 minutes, on a local page.
  Sonnet 5.5 gets the automatic checks only: same price, so it is less urgent.

**Haiku passes** only with no more hard failures than Sonnet 5 AND a win or tie in at least 6 of 10 pairs.
Small sample: it catches a clear drop, it does not prove equality. A pass allows #141 to proceed, nothing ships by itself.

## Roles, DB, privacy
No role, table, RLS, share page or `/privacy` change. Phase 1 touches an Edge Function file, so `eng-security` reviews it.

## Delivery
Own worktree and branch `feat/generate-evals`, PR against `agent-chat`. Roi merges.
Scans (vouchers, passports) are not covered: they stay on Sonnet, and real documents must not be used as fixtures.
