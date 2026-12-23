-- Shabbat times on the share page (migration 033, docs/plans/2026-12-21-share-shabbat-times.md):
-- off by default and invisible when off, shown only while they match the trip, who may flip the
-- switch, and that no client can read or write the stored times.
-- The fixture trip belongs to an ordinary (non-agent) owner. 18.12.2026 is a Friday.

UPDATE public.trips SET start_date = '2026-12-17', end_date = '2026-12-20' WHERE id = pg_temp.id('trip');
-- Someone on the trip keeps kosher: the switch and the page must not react to it.
UPDATE public.participants SET preferences = ARRAY['kosher'] WHERE trip_id = pg_temp.id('trip');

-- The Edge Function's role reads the fixture ids below.
GRANT SELECT ON ids TO service_role;
DO $$ BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO service_role', pg_my_temp_schema()::regnamespace);
END $$;

CREATE FUNCTION pg_temp.page() RETURNS JSONB LANGUAGE sql AS $$
  SELECT public.get_shared_trip('test-slug-0123456789')
$$;
GRANT EXECUTE ON FUNCTION pg_temp.page() TO authenticated, anon;

-- Default ---------------------------------------------------------------------------------
SELECT pg_temp.check('the switch is off on every existing trip',
  NOT EXISTS (SELECT 1 FROM trips WHERE show_shabbat_times));
SELECT pg_temp.login_anon();
CREATE TEMP TABLE page_never ON COMMIT DROP AS SELECT pg_temp.page() AS p;
SELECT pg_temp.check('anon: no shabbat key when nothing was ever fetched, though a participant keeps kosher',
  NOT (pg_temp.page() ? 'shabbat'));
RESET ROLE;

-- The server (service role) stores the times, as `ask` does --------------------------------
SET LOCAL ROLE service_role;
INSERT INTO trip_shabbat_times (trip_id, destination, start_date, end_date, days) VALUES
  (pg_temp.id('trip'), 'Rome', '2026-12-17', '2026-12-20',
   '[{"date":"2026-12-19","candles":null,"havdalah":"17:31","holiday":null,"holiday_en":null,"restricted":true,"note":"SECRET-DAY"},
     {"date":"2026-12-18","candles":"16:21","havdalah":null,"holiday":null,"holiday_en":null,"restricted":false}]');
RESET ROLE;

-- Off ----------------------------------------------------------------------------------------
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: switch off = the payload is byte-for-byte what it was before times existed',
  pg_temp.page()::text = (SELECT p::text FROM page_never));
RESET ROLE;

-- Who may flip it ------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.flip(v BOOLEAN) RETURNS INT LANGUAGE sql AS $$
  SELECT pg_temp.try(format('UPDATE trips SET show_shabbat_times = %L WHERE id = %L', v, pg_temp.id('trip')))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.flip(BOOLEAN) TO authenticated, anon;

SELECT pg_temp.login(pg_temp.id('editor'));
SELECT pg_temp.check('editor: cannot switch the times on (blocked by the guard)', pg_temp.flip(true) = -1);
SELECT pg_temp.check('editor: can still edit the rest of the trip',
  pg_temp.try(format('UPDATE trips SET title = %L WHERE id = %L', 'Renamed', pg_temp.id('trip'))) = 1);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('participant'));
SELECT pg_temp.check('participant: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('viewer: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('pending'));
SELECT pg_temp.check('pending member: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('removed'));
SELECT pg_temp.check('removed member: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('stranger: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('demo'), true);
SELECT pg_temp.check('demo user: cannot switch the times on for someone else''s trip', pg_temp.flip(true) = 0);
UPDATE trips SET show_shabbat_times = true WHERE id = pg_temp.id('demo_trip');
SELECT pg_temp.check('demo user: on their own copy the switch stays off (it can''t be shared)',
  (SELECT NOT show_shabbat_times FROM trips WHERE id = pg_temp.id('demo_trip')));
SELECT pg_temp.check('demo user: cannot share and switch on in one write',
  pg_temp.try(format('UPDATE trips SET is_shared = true, show_shabbat_times = true WHERE id = %L', pg_temp.id('demo_trip'))) = -1);
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('logged-out visitor: cannot switch the times on', pg_temp.flip(true) = -1);
RESET ROLE;

-- The lead client manages who joins (024), not what is public.
UPDATE trip_members SET is_lead = true WHERE trip_id = pg_temp.id('trip') AND user_id = pg_temp.id('participant');
SELECT pg_temp.login(pg_temp.id('participant'));
SELECT pg_temp.check('lead client: cannot switch the times on', pg_temp.flip(true) = 0);
RESET ROLE;

-- On -------------------------------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('owner: can switch the times on', pg_temp.flip(true) = 1);
UPDATE trips SET show_shabbat_times = true WHERE id = pg_temp.id('trip');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: Friday candle lighting and Saturday havdalah, in date order',
  pg_temp.page() -> 'shabbat' -> 'days' = '[
    {"date":"2026-12-18","candles":"16:21","havdalah":null,"holiday":null,"holiday_en":null,"restricted":false},
    {"date":"2026-12-19","candles":null,"havdalah":"17:31","holiday":null,"holiday_en":null,"restricted":true}]'::jsonb);
SELECT pg_temp.check('anon: the shabbat key holds only the days, and only known fields of each',
  (SELECT array_agg(k) FROM jsonb_object_keys(pg_temp.page() -> 'shabbat') k) = ARRAY['days']
  AND position('SECRET' in pg_temp.page()::text) = 0);
SELECT pg_temp.check('anon: the rest of the payload is unchanged, and nothing hints at the participants',
  pg_temp.page() - 'shabbat' = (SELECT p FROM page_never)
  AND pg_temp.page()::text !~* 'kosher|preferences|participant|show_shabbat');
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('editor'));
SELECT pg_temp.check('editor: cannot switch the times off either', pg_temp.flip(false) = -1);
RESET ROLE;

-- Stale: the trip moved on, the times didn't -------------------------------------------------------
CREATE FUNCTION pg_temp.shown_after(change TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE shown BOOLEAN;
BEGIN
  BEGIN
    EXECUTE format('UPDATE public.trips SET %s WHERE id = %L', change, pg_temp.id('trip'));
    shown := pg_temp.page() ? 'shabbat';
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN RETURN shown;
  END;
END $$;
SELECT pg_temp.check('control: an unrelated edit keeps the times', pg_temp.shown_after($$title = 'Other'$$));
SELECT pg_temp.check('stale: a new start date hides the times', NOT pg_temp.shown_after($$start_date = '2026-12-16'$$));
SELECT pg_temp.check('stale: a new end date hides the times', NOT pg_temp.shown_after($$end_date = '2026-12-27'$$));
SELECT pg_temp.check('stale: a new destination hides the times', NOT pg_temp.shown_after($$destination = 'Oslo'$$));
SELECT pg_temp.check('stale: a trip without dates shows no times',
  NOT pg_temp.shown_after('start_date = NULL') AND NOT pg_temp.shown_after('end_date = NULL'));
-- An editor may move the dates; that alone must hide the times.
SELECT pg_temp.login(pg_temp.id('editor'));
UPDATE trips SET end_date = '2026-12-27' WHERE id = pg_temp.id('trip');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('stale: after an editor''s change the payload looks exactly like "off"',
  NOT (pg_temp.page() ? 'shabbat'));
RESET ROLE;
SET LOCAL ROLE service_role;
UPDATE trip_shabbat_times SET end_date = '2026-12-27' WHERE trip_id = pg_temp.id('trip');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('refresh: times recomputed for the new dates are shown again', pg_temp.page() ? 'shabbat');
RESET ROLE;

-- The stored times: no client access, not even for the owner ------------------------------------------
CREATE FUNCTION pg_temp.table_closed() RETURNS BOOLEAN LANGUAGE sql AS $$
  SELECT pg_temp.try('SELECT * FROM trip_shabbat_times') = -1
     AND pg_temp.try(format($q$INSERT INTO trip_shabbat_times (trip_id, destination, start_date, end_date, days)
                              VALUES (%L, 'Paris', '2026-12-17', '2026-12-20', '[]')$q$, pg_temp.id('demo_trip'))) = -1
     AND pg_temp.try($q$UPDATE trip_shabbat_times SET days = '[]'$q$) = -1
     AND pg_temp.try('DELETE FROM trip_shabbat_times') = -1
$$;
GRANT EXECUTE ON FUNCTION pg_temp.table_closed() TO authenticated, anon;
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('owner: cannot read or write the stored times', pg_temp.table_closed());
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('editor'));
SELECT pg_temp.check('editor: cannot read or write the stored times', pg_temp.table_closed());
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('demo'), true);
SELECT pg_temp.check('demo user: cannot read or write the stored times', pg_temp.table_closed());
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: cannot read or write the stored times', pg_temp.table_closed());
RESET ROLE;

-- Cloned showcase ----------------------------------------------------------------------------------------
UPDATE public.trips SET is_showcase = true WHERE id = pg_temp.id('trip');
SELECT pg_temp.login(pg_temp.id('demo'), true);
CREATE TEMP TABLE demo_copy ON COMMIT DROP AS SELECT public.clone_showcase_trip('test-slug-0123456789') AS id;
RESET ROLE;
SELECT pg_temp.check('demo copy of a showcase: switch off and no stored times',
  (SELECT NOT show_shabbat_times FROM trips WHERE id = (SELECT id FROM demo_copy))
  AND NOT EXISTS (SELECT 1 FROM trip_shabbat_times WHERE trip_id = (SELECT id FROM demo_copy)));
-- A registered private user can copy it too, and may share their copy.
SELECT pg_temp.login(pg_temp.id('stranger'));
CREATE TEMP TABLE own_copy ON COMMIT DROP AS SELECT public.clone_showcase_trip('test-slug-0123456789') AS id;
UPDATE trips SET is_shared = true WHERE id = (SELECT id FROM own_copy);
SELECT pg_temp.check('registered user''s copy: shared, and its page has no times',
  public.get_shared_trip((SELECT share_slug FROM trips WHERE id = (SELECT id FROM own_copy))) IS NOT NULL
  AND NOT (public.get_shared_trip((SELECT share_slug FROM trips WHERE id = (SELECT id FROM own_copy))) ? 'shabbat'));
UPDATE trips SET show_shabbat_times = true WHERE id = (SELECT id FROM own_copy);
SELECT pg_temp.check('registered user''s copy: switching on shows nothing until its own times are fetched',
  NOT (public.get_shared_trip((SELECT share_slug FROM trips WHERE id = (SELECT id FROM own_copy))) ? 'shabbat'));
RESET ROLE;

-- Unshared ---------------------------------------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('owner'));
UPDATE trips SET is_shared = false WHERE id = pg_temp.id('trip');
SELECT pg_temp.check('unsharing switches the times off', (SELECT NOT show_shabbat_times FROM trips WHERE id = pg_temp.id('trip')));
UPDATE trips SET show_shabbat_times = true WHERE id = pg_temp.id('trip');
SELECT pg_temp.check('an unshared trip can''t have the switch on', (SELECT NOT show_shabbat_times FROM trips WHERE id = pg_temp.id('trip')));
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: an unshared trip returns nothing', pg_temp.page() IS NULL);
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('owner'));
UPDATE trips SET is_shared = true WHERE id = pg_temp.id('trip');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: sharing again does not bring the times back by itself',
  pg_temp.page() IS NOT NULL AND NOT (pg_temp.page() ? 'shabbat'));
RESET ROLE;

-- INSERT path (the cases above only UPDATE) ---------------------------------------------------
-- Without their showcase copies, so a refusal below is not the one-trip limit (029).
DELETE FROM trips WHERE id IN (SELECT id FROM demo_copy UNION ALL SELECT id FROM own_copy);
SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('stranger: cannot insert a trip for someone else with the times on',
  pg_temp.try(format($q$INSERT INTO trips (user_id, title, destination, is_shared, show_shabbat_times)
                        VALUES (%L, 'x', 'Rome', true, true)$q$, pg_temp.id('owner'))) = -1);
INSERT INTO trips (id, user_id, title, destination, show_shabbat_times)
  VALUES ('10000000-0000-0000-0000-0000000000a9', pg_temp.id('stranger'), 'x', 'Rome', true);
SELECT pg_temp.check('registered user: a new private trip cannot start with the switch on',
  (SELECT NOT show_shabbat_times FROM trips WHERE id = '10000000-0000-0000-0000-0000000000a9'));
DELETE FROM trips WHERE id = '10000000-0000-0000-0000-0000000000a9';
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('demo'), true);
SELECT pg_temp.check('demo user: cannot insert a shared trip with the times on',
  pg_temp.try(format($q$INSERT INTO trips (user_id, title, destination, is_shared, show_shabbat_times)
                        VALUES (%L, 'x', 'Rome', true, true)$q$, pg_temp.id('demo'))) = -1);
INSERT INTO trips (id, user_id, title, destination, show_shabbat_times)
  VALUES ('10000000-0000-0000-0000-0000000000b9', pg_temp.id('demo'), 'x', 'Rome', true);
SELECT pg_temp.check('demo user: a new trip of theirs starts with the switch off',
  (SELECT NOT show_shabbat_times FROM trips WHERE id = '10000000-0000-0000-0000-0000000000b9'));
DELETE FROM trips WHERE id = '10000000-0000-0000-0000-0000000000b9';
RESET ROLE;
SELECT pg_temp.check('stored times: no client privilege of any kind (TRUNCATE and REFERENCES too)', NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r,
                unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  WHERE has_table_privilege(r, 'public.trip_shabbat_times', p)));

-- Deleting the trip deletes its times
DELETE FROM public.trips WHERE id = pg_temp.id('trip');
SELECT pg_temp.check('deleting the trip deletes its stored times',
  NOT EXISTS (SELECT 1 FROM trip_shabbat_times WHERE trip_id = pg_temp.id('trip')));
