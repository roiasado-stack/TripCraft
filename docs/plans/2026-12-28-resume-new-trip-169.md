# Resume a new trip that was started and not finished (#169)

Approved by Roi 2026-12-27 (management hub, "מאושר"). Business item: approvals #169.

**Why:** on 2026-12-26 a private user scanned 3 documents successfully, left after 3.5 minutes and has no trip.
The wizard keeps everything in memory until "יצירת הטיול", so leaving loses it all. Why they left is unknown.

**Goal:** someone who comes back to the app sees "המשך את הטיול שהתחלת" and gets back the destination, dates,
flights, stays and travellers already recognised.

**Non-goals:** no migration, no server storage, no change to scanning, prices or limits; the agency flow
(`/agency/new`) is not changed; original files are not stored (they must be picked again).

## One phase

Pure logic in `src/lib/trip-draft-store.ts` (+ `.test.ts`): serialize / parse / expire. Storage in
`localStorage`, one key per user id, versioned; every access in try/catch (blocked or full storage must never
break the wizard).

Acceptance criteria:
1. In `/new`, any real content (destination, a traveller, a flight/stay/transfer) is saved as it changes, with the
   step. A reload or leaving with X and coming back offers to continue, with everything restored.
2. **Results scanned in ImportBookings but not yet confirmed are saved too** (this is where the user of 26.12 most
   likely was). Coming back restores them for review; closing the modal by accident no longer loses them.
   A scan costs an AI call, so restoring must never re-scan.
3. The user chooses: "להמשיך" or "להתחיל מחדש" (deletes the draft). Never fill silently. The home screen shows
   one quiet card "המשך את הטיול שהתחלת" with the destination, only when a draft exists.
4. Not stored: File objects, booking/confirmation codes, ticket numbers, birth dates, prices. The resume notice says plainly that files and booking codes were not kept and need to be added again. An age already
   computed for the wizard may be kept.
5. Deleted: when the trip is created, on "להתחיל מחדש", on sign-out, 14 days after the last change (checked on
   read, and the expired entry is really removed), and when another account signs in on the same browser.
6. Demo (anonymous) visitors: nothing is stored. A user at the trip limit does not see the card.
7. A corrupt or older-version draft is ignored and removed; no crash.
8. `/privacy` gets one Hebrew sentence on what is kept on the device, for how long and how it is deleted.
9. The agency flow behaves exactly as before (ImportBookings is shared: `context="agent"` stores nothing).
10. Unit tests: round trip, expiry, other user, corrupt JSON, excluded fields, a multi-stop trip with domestic
    flights (all legs `outbound`). `npm run check` green.
