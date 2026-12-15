# TripCraft

Hebrew-first, RTL, mobile-first trip companion. React 18 + Vite + TS + Tailwind v4,
Supabase for auth/DB/storage. Setup steps live in README.md — don't duplicate them here.

## Commands

```
npm run dev        # Vite on :5173 (preview via .claude/launch.json, name "tripcraft")
npm run check      # the gate: typecheck · lint · rules · test · build — run it after edits
npm run test:db    # RLS / who-sees-what tests in a throwaway DB built from schema.sql + migrations (local Docker; after any supabase/ change)
npm run typecheck  # tsc -b --noEmit
npm run lint       # ESLint, bug rules only (hooks, unreachable code…) — no style rules
npm run rules      # scripts/check-rules.mjs: this file's rules (RTL, hex, imports, migrations)
npm run test       # Vitest unit tests, *.test.ts next to the code in src/lib
npm run build      # tsc -b && vite build
```

Local Supabase (Docker Desktop) for anything touching RLS or Edge Functions:
`npx supabase start`, then apply `supabase/schema.sql` and every `supabase/migrations/0NN_*.sql`
in order with `docker exec -i supabase_db_tripcraft psql -U postgres -d postgres < file` (the CLI's own
migration runner is off in `supabase/config.toml` on purpose).
Production runs the `production` branch (frozen, tagged `prod-YYYY-MM-DD`); development happens on `agent-chat`
and feature branches and is never deployed to prod from there. A cloud dev database, `TripCraft-dev`
(`xneydbffncoqowtgkhxv`), backs `--mode devcloud` (launch.json "tripcraft-devcloud"). Release steps are in README. `.claude/launch.json` → "tripcraft-local"
runs Vite on :5174 against it via `.env.localstack`. Test accounts belong there, never in production.

## Tests and gates

- `supabase/tests/*.sql` run inside a rolled-back transaction after `_helpers.sql` (fixture: one trip,
  one user per role, a demo user). They are the executable version of "Who sees a trip" below. A new
  table, policy, RPC or role behaviour gets cases there in the same change; a security bug gets a case
  that fails before the fix. Anything limited to agent trips (or any other kind of trip/user) also gets
  a case proving it does nothing on an ordinary user's trip — the lead client shipped without one and
  reached regular trips (caught only in final review, #13).
- Every exemption from a limit ("doesn't count", "is free") names in the plan who can create the
  exempt thing, and gets a case where the *limited* user creates it themselves. The private one-trip
  limit (029) exempted showcase copies, but any owner can switch "try it yourself" on, so a private
  user could copy their own trip without end (caught only in security review, #59).
- Every paid AI call holds its **worst-case** cost in `agent_runs` *before* the caps are read
  (input after every clamp/length limit + its full `max_tokens` of output). A new `generate` kind
  goes into `PAID_CALL_WORST_CASE` (`generate/cost-hold.ts`); `src/lib/cost-hold-coverage.test.ts`
  fails until it is there and its hold covers it. Holds below the real cost let one account outspend
  the daily caps with parallel requests — security review found it one route at a time (#78).
- Unit tests only for pure logic in `src/lib` (parsers, permissions, URL builders). No component tests,
  no mocking Supabase — RLS is tested against the real database instead.
- Logic that reads flights or trip days (`supabase/functions/generate/bookings.ts`, the itinerary, the
  `ask` snapshot) is also tested on a multi-stop trip with domestic flights. The scan saves every leg
  that doesn't land in Israel as `outbound`, so domestic legs are `outbound` too. Single-destination
  fixtures hid that, and an agency's 4-stop trip was planned only from its last domestic flight
  (production, 2026-11-15, #42).
- ESLint is limited to bug-catching rules on purpose; there is no formatter. A justified exception to
  a repo rule goes in `ALLOW` in `scripts/check-rules.mjs` with its reason — never loosen the rule.

## Engineering workflow

Non-trivial work goes through the `/ship` skill (`.claude/skills/ship`): route → plan Roi approves →
build each phase → review + runtime verify + gates → final review → PR with evidence → retro. Its
agents are in `.claude/agents/eng-*.md` (implementer, reviewer, security, verifier). The other agents
there are the business team; they never touch code.

## Language and layout

- All user-facing strings are **Hebrew**, written inline in the JSX. No i18n layer — don't add one.
  One approved exception (Roi, 2026-10-26): the public share page opens in English with `?lang=en`
  for agencies abroad. Its English lives in `@/lib/share-english`, read via `useShareEnglish()` by the
  components that render there; Hebrew stays inline. Don't extend it to other screens without asking.
- `index.html` sets `lang="he" dir="rtl"` globally. For layout use logical Tailwind utilities
  (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`), not `ml-`/`mr-`/`left-`/`right-`. A few physical
  ones remain for purely decorative absolute positioning (blur blobs) — that case is fine.
- Comments and identifiers are English. Only the strings are Hebrew.
- Fonts: `font-display` (Rubik) for headings, `font-sans` (Heebo) for body.

## UI

- Primitives live in `src/components/ui.tsx` (Button, Card, Input, Field, Modal, Segmented,
  Chip, Badge, EmptyState, Spinner…). Reuse them; don't pull in a component library.
- Colors come from the CSS variables in `src/styles.css` — use the semantic Tailwind names
  (`bg-primary`, `text-muted-foreground`, `bg-sun`, `border-border`). Never hardcode a hex.
  The palette comes from the logo (sky blue tint, sun amber for "now", night blue dark mode) and
  every text pair is WCAG AA in both modes — `npm run rules` measures the tokens and fails below
  4.5:1, so when you add a token pair, add it to `PAIRS` in `scripts/check-rules.mjs`.
- Icons: `lucide-react` only. Merge classes with `cn()` from `@/lib/utils`.
- Screens are phone-width: `mx-auto max-w-lg` inside `TripLayout`.

## Data

- One client: `supabase` from `@/lib/supabase`. It's **untyped on purpose** — assert row shapes
  at the call site with the interfaces in `@/lib/types` (`data as Trip[]`). Don't generate types.
- Components query Supabase directly inside `useEffect`/handlers. There's no data layer,
  no react-query, no global store — keep it that way.
- Trip-wide state comes from `useTrip()` (`@/routes/trip/TripLayout`): `trip`, `role`, `participants`,
  `reloadParticipants()`, `openShare()`. After a write, call the reload function rather than
  mutating local state.
- A trip can be opened by its owner or by a member (viewer / participant / editor — migration 015).
  Gate every edit control with `can(role, "manage" | "edit" | "participate")` from `@/lib/permissions`;
  it mirrors the RLS policies, which are the real authority. Never filter trips by `user_id` to
  mean "can see it" — RLS already returns exactly what the caller may read.
- Feedback on writes goes through `useToast()` — Hebrew message on both success and failure.
- Trip dates (`start_date`, `check_in`, `day_date`…) are the traveller's calendar day: parse and
  format them only through `@/lib/trip-dates` (`parseLocalDate`, `localDateString`, `daysFrom`…).
  `new Date("2026-11-15")` is UTC midnight and `toISOString().slice(0, 10)` is the UTC day — both
  were real bugs, and `npm run rules` now rejects them.
- The database's day is different: `current_date` / `now()::date` is the **UTC** day. A client
  check that has to agree with a day the server writes (e.g. "already recorded today") uses
  `serverDay()` from `@/lib/install-metrics`, never the local day — mixing them lost every app open
  just after Israeli midnight (caught in review, 2026-11-09).

## Supabase schema

- `supabase/schema.sql` is the **base** schema for a new project only; the full schema is that file
  plus every migration in order (015 replaces its owner-only policies). Never re-run `schema.sql` on
  an existing database — its old policies would be OR'd back in. Changes go in a new numbered
  file under `supabase/migrations/`. Both are applied by pasting into the SQL Editor — there is
  no CLI migration flow here.
- **Every table needs RLS.** Trip child tables use the role helpers from migration 015:
  `can_view_trip(trip_id)` for SELECT, and `can_edit_trip` / `can_participate_trip` for writes
  (copy the `DO $$` loop there). Index `trip_id`. Owner-only things (invites, members, sharing)
  use `owns_trip`. **No table gets an `anon` grant or a "shared read" policy** — that let anyone
  list every shared trip without the slug (closed in 013). Each migration ends with the check
  query that must return zero rows.
- Rows a member creates carry their author (`created_by` / `uploaded_by` / `user_id`, defaulting to
  `auth.uid()`); strip that column when copying rows, or RLS rejects the insert.
- Roles live in `user_roles`, never on `profiles`.
- A function that uses the service role never reads free text a user writes (e.g.
  `documents.storage_path`), unless the column has a length limit in the database. An unbounded value
  let any participant make a trip and its owner's account undeletable, three different ways, before
  `delete-trip` stopped reading it (caught only in security review, #137).
- Documents go in the private `trip-docs` bucket, keyed `<auth.uid()>/…` — the storage policies
  depend on that first path segment.

## Who sees a trip

- **Public brochure** — `/share/:slug` (`SharePage`) is read-only and served to **anonymous**
  visitors. It reads everything through one RPC, `get_shared_trip(slug)` (latest definition in
  023), which returns only the fields the page renders. Anything new that should appear there goes
  into that function (new migration) and `SharedTripPayload` in `@/lib/types` — never booking refs,
  participants, documents or notes. The page must never assume a logged-in user.
- **Members** — invited by a per-role link (`/join/:token`, `JoinPage`), joined through
  `accept_trip_invite`, approved by the owner in `TripMembers`. They see the full trip under their
  own login, limited by role.
- **Demo visitors** — "try it yourself" on a showcase trip signs them in anonymously and clones the
  trip (`clone_showcase_trip`). `useAuth().isAnonymous` is true; they can't share, invite or
  upload, get a tiny AI allowance, and are deleted after 7 days by `pg_cron`.

Everything else sits behind `ProtectedRoute`, except the public legal pages (`/terms`, `/privacy`,
`/credits`, `/accessibility` in `LegalPages.tsx`; business details in `@/lib/legal`). A new data
flow to a third party, or a change in who can see what, means updating `/privacy`.

## AI and Google login are live

Both are deployed and enabled in production (as of 2026-09-09) — don't describe them as
placeholder or disabled.
- AI generation (`src/lib/ai.ts` → `supabase/functions/generate`) and the conversational agent
  (`supabase/functions/ask`) both need `ANTHROPIC_API_KEY` set as a Supabase secret to work; a
  missing/misconfigured secret is the actual failure mode to check for, not "not built yet."
  `generateContent` still returns `{ ok: false, error: "not_deployed" }` if the function itself
  is ever missing — keep handling that case rather than assuming it's always up.
- Google login is enabled in Supabase Auth (Providers → Google), with its own OAuth client in
  the "Travel App" Google Cloud project.
- `generate` attaches Wikipedia cover photos + Nominatim coordinates and dedupes repeated AI
  presses — details (caching, licenses, Hebrew geocoding) in `docs/ai-media-pipeline.md`.

There is no offline support.
