# Agency first run: empty itinerary, failed scan, stale screen (#132)

Approved by Roi 2026-12-16 (business/approvals.md #132). Spec: business/product/agency-first-run-2026-12-12.md
(A+B), acceptance criteria from business/product/dev-prep-2026-12-17.md §ב. Route: **Straight**.

## Goal
A new agent never hits a dead end in her first trip: she is told what happened and given one way on.

## Non-goals
Agent sign-up / approval flow (`AgentRoute`, SettingsPage), auto-approval, RLS or data changes, `generate`,
traveller screens beyond the `?add=1` entry, email notifications. No migration, no Edge Function,
no share page, no `/privacy` change.

## Phase 1 (single phase, client only)
- `AgencyTripPage`: an empty itinerary says why (built from the documents, which hold no daily plan — or
  simply no activities yet when there are no documents) and offers ONE button, "הוספת פעילות למסלול",
  opening the trip's itinerary with the "+" sheet already open (new item / AI suggestion / import).
  Gated `can(role, "edit")`.
- `ItineraryTab`: `?add=1` opens the "+" sheet on arrival for editors, then drops the param.
- `AgencyTripPage`: when the tab becomes visible again, reload the itinerary summary, client and
  document count, plus `reloadTrip()` / `reloadParticipants()` — quietly, no spinner.
- `ImportBookings` (agent context only, via `onManual`): when no file was recognised, a box explains
  why it happens and offers "מילוי ידני", which closes the scan and opens the manual form. Neutral-gender
  toast in the agent context; the traveller wizard is unchanged.
- `AgentNewTripPage`: while "יצירת הטיול" is disabled, a line above it says "חסר יעד…"; tapping it
  focuses the destination field.

## Acceptance criteria (phone, 390px, as an approved agent, local)
1. Agency trip with documents and no itinerary: the sentence + one large button; RTL; no horizontal scroll.
2. Button opens `/trip/:id/itinerary` in a new tab with the "הוספה למסלול" sheet open.
3. Unrecognised file in the new-trip scan: neutral message + "מילוי ידני" → the manual form (step 2).
4. Disabled "יצירת הטיול": the line says what is missing; it disappears once a destination is typed.
5. Add an activity in the other tab, return: the agency screen shows it without a manual reload.
6. `npm run check` green; Hebrew strings; dark mode readable.
