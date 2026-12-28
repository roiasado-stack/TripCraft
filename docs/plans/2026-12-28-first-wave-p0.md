# Before the first wave of agents: five P0 items

Roi's spec of 2026-12-28 (PROMPT.md, SPEC.md, live verification). Only these five; nothing goes to production without his approval.

| # | Item | Where |
|---|---|---|
| 1 | One sample link across the site | `/sample-trip`, `src/lib/sample-trip.ts`, `LandingPage` |
| 2 | The sample looks like a client's page: sample agency, named hotel, dates, one document; no recommendations, none were verified | `SharedTripView` (shared with `/share/:slug`), `SampleTripPage`, `SampleDocumentPage` |
| 3 | Price, pilot, limits and one clear action on `/agents` | `agent-offer.ts`, `AgentOffer` |
| 4 | Sample opens by link code | migration 033, `demo-source.ts`, `/admin/monitoring`, `/privacy` |
| 5 | An agent who doesn't subscribe is blocked; sent links stay readable for a while | migration 034, `agent-plan.ts`, `ask` / `generate`, agency screens, `/admin/agents`, `/privacy` |

## Decisions

- **Who can be blocked.** Only an account on `pilot` terms, after its last day. Accounts decided before this migration become `custom` and are never blocked by it: agents were promised three months, or a fixed price. Roi sets each one by hand in `/admin/agents`.
- **The rule is worked out from the date**, on every check. No cron job has to run for the block to start.
- **The block covers the whole trip**, members included: an editor can't keep editing for the agent. Reading, revoking a link, approving someone who already asked, and deleting stay possible.
- **Client link** (`/share`, `/join`, the demo clone): open until the trip ends or 60 days after the pilot, whichever is first.
- **Link codes** are `<wave>-<agency>`, for example `/sample-trip?src=wave1-agency`. Stored with the time only, 180 days. Do Not Track / GPC opens are stored without the code.
- **Exempt from the block:** admins, `paid`, `custom`. Only an admin can set terms, so an agent can't exempt themselves.

## Open, for Roi

- Members who already joined keep reading after the link closes. The spec speaks only about the link.
- "One real client trip" is how the pilot is described; the product doesn't limit a pilot to one trip.
- No billing exists: `paid` is a mark set by hand.

## Production order

1. SQL Editor: `033_demo_opens.sql`, then `034_agent_pilot_end.sql`. Each ends with a check that must return zero rows.
2. Edge Functions: `ask`, `generate`.
3. Web.
4. `/admin/agents`: go over the terms of every existing agent.
