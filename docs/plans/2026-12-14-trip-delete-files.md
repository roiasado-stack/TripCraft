# #137: deleting a trip deletes its files (approved by Roi 2026-12-14)

**Goal:** what `/privacy` already says ("deleting a trip deletes all its data") becomes true for uploaded files.

**Non-goals:** cleaning up files already orphaned by past deletions (needs a count and Roi's approval first);
files whose `documents` insert failed on a trip that is never deleted.

**One phase.** New Edge Function `delete-trip` (service role, owner check), used by both delete buttons and by
account deletion. No migration, no policy change, so nobody gains read access to anyone's documents.

Acceptance:
1. Owner deletes a trip (home card; agency trip screen): trip gone, and every file of it gone from `trip-docs`,
   including a member's private upload.
2. Editor / participant / viewer / stranger / anonymous caller of the function: refused, nothing removed.
3. Files of the owner's other trips, and of other users' trips, stay.
4. Account deletion removes member uploads on the deleted account's trips.
5. A failed file removal keeps the trip.

**Release:** `supabase functions deploy delete-trip` before the site.

After review (2026-12-15):
- `documents.storage_path` is user-written, so it is never sent to Storage or into a query URL; only
  listed objects are removed. Folders swept: owner, every member, every uploader.
- Criterion 5 stands for real Storage/DB failures. Past 20,000 rows or 10,000 files per folder the
  remainder is left behind and logged, so a member can't make a trip or account undeletable.
- At most 50 folders per call are listed because a row points into them (moved documents).
- Left as before: the browser clears the caller's own folder before the function runs, so a failed
  account deletion can leave the account without those files; retrying finishes it.
- Not swept: files nested by hand under a trip folder, and an upload racing the deletion.
- Account deletion: the function removes the files and then calls `delete_my_account()` itself.
