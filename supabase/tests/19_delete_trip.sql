-- What the delete-trip Edge Function (#137) leans on. It deletes files with the
-- service role, so these rules are what stop one user steering it at another's.

SELECT pg_temp.check('documents_path_owner_check exists',
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_path_owner_check'
          AND conrelid = 'public.documents'::regclass));
SELECT pg_temp.check('trips: the only DELETE-capable policies are the owner''s',
  NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trips'
              AND cmd IN ('DELETE', 'ALL') AND qual NOT LIKE '%user_id%'));

SELECT pg_temp.login(pg_temp.id('participant'));
SELECT pg_temp.check('participant: cannot add a document in the owner''s name',
  pg_temp.try(format('INSERT INTO documents (trip_id, name, storage_path, uploaded_by) VALUES (%L, %L, %L, %L)',
    pg_temp.id('trip'), 'x', pg_temp.id('owner') || '/x.pdf', pg_temp.id('owner'))) = -1);
SELECT pg_temp.check('participant: cannot point a document into the owner''s folder',
  pg_temp.try(format('INSERT INTO documents (trip_id, name, storage_path) VALUES (%L, %L, %L)',
    pg_temp.id('trip'), 'x', pg_temp.id('owner') || '/../x.pdf')) = -1);
SELECT pg_temp.check('participant: cannot delete the trip',
  pg_temp.try(format('DELETE FROM trips WHERE id = %L', pg_temp.id('trip'))) = 0);
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('viewer: cannot delete the trip',
  pg_temp.try(format('DELETE FROM trips WHERE id = %L', pg_temp.id('trip'))) = 0);
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('stranger: cannot delete the trip',
  pg_temp.try(format('DELETE FROM trips WHERE id = %L', pg_temp.id('trip'))) = 0);
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('owner: cannot hand the trip to someone else',
  pg_temp.try(format('UPDATE trips SET user_id = %L WHERE id = %L', pg_temp.id('stranger'), pg_temp.id('trip'))) = -1);
RESET ROLE;
