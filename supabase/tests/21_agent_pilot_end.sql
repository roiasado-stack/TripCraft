-- The end of an agent's pilot (migration 034): who is blocked, what stays readable, for how long.

INSERT INTO auth.users (id, email, aud, role, is_anonymous, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000ad', 'admin@test.local',  'authenticated', 'authenticated', false, now()),
  ('00000000-0000-0000-0000-0000000000a5', 'agent@test.local',  'authenticated', 'authenticated', false, now()),
  ('00000000-0000-0000-0000-0000000000c5', 'client@test.local', 'authenticated', 'authenticated', false, now());
INSERT INTO ids VALUES
  ('admin',  '00000000-0000-0000-0000-0000000000ad'),
  ('agent',  '00000000-0000-0000-0000-0000000000a5'),
  ('client', '00000000-0000-0000-0000-0000000000c5'),
  ('atrip',  '10000000-0000-0000-0000-0000000000a5');
INSERT INTO public.user_roles (user_id, role) VALUES (pg_temp.id('admin'), 'admin');

-- Approval starts the pilot -----------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT public.request_agent_access('Agency', '050-1');
SELECT pg_temp.check('agent: the request is on pilot terms, with no end date yet',
  (my_agent_plan() ->> 'terms') = 'pilot' AND (my_agent_plan() ->> 'pilot_ends_on') IS NULL
  AND NOT (my_agent_plan() ->> 'blocked')::boolean);
SELECT pg_temp.check('agent: cannot set their own terms (RPC)',
  pg_temp.try(format('SELECT admin_set_agent_plan(%L, %L)', pg_temp.id('agent'), 'paid')) = -1);
SELECT pg_temp.check('agent: cannot set their own terms (table)', pg_temp.try('UPDATE agent_accounts SET terms = ''paid''') = -1);
SELECT pg_temp.login(pg_temp.id('admin'));
SELECT public.admin_decide_agent(pg_temp.id('agent'), true);
SELECT pg_temp.check('admin: approval sets the last day to 30 days from today',
  (SELECT pilot_ends_on = (now() AT TIME ZONE 'Asia/Jerusalem')::date + 30 AND NOT blocked
   FROM admin_list_agents() WHERE user_id = pg_temp.id('agent')));
SELECT public.admin_set_agent_plan(pg_temp.id('agent'), 'pilot', (now() AT TIME ZONE 'Asia/Jerusalem')::date);
SELECT public.admin_decide_agent(pg_temp.id('agent'), true);
SELECT pg_temp.check('admin: approving again does not restart the pilot',
  (SELECT pilot_ends_on = (now() AT TIME ZONE 'Asia/Jerusalem')::date FROM admin_list_agents() WHERE user_id = pg_temp.id('agent')));
SELECT pg_temp.check('admin: a pilot needs a last day',
  pg_temp.try(format('SELECT admin_set_agent_plan(%L, %L)', pg_temp.id('agent'), 'pilot')) = -1);

-- The agent's trip, sent to a client, while the pilot runs (its last day) ------------------------
SELECT pg_temp.login(pg_temp.id('agent'));
INSERT INTO public.trips (id, user_id, title, destination, start_date, end_date, is_shared, share_slug) VALUES
  (pg_temp.id('atrip'), pg_temp.id('agent'), 'Client trip', 'Rome', current_date + 5, current_date + 100, true, 'agent-slug-0123456789');
INSERT INTO public.trip_clients (trip_id, client_name) VALUES (pg_temp.id('atrip'), 'CLIENT');
INSERT INTO public.trip_invites (trip_id, role, token, requires_approval) VALUES
  (pg_temp.id('atrip'), 'participant', 'agent-group-token', false);
INSERT INTO public.trip_chat_messages (trip_id, role, content, user_id) VALUES (pg_temp.id('atrip'), 'user', 'q', pg_temp.id('agent'));
SELECT pg_temp.check('last day of the pilot: the agent still edits',
  can_edit_trip(pg_temp.id('atrip')) AND NOT my_ai_blocked(pg_temp.id('atrip'))
  AND pg_temp.try('UPDATE trips SET title = ''x'' WHERE title = ''Client trip''') = 1);
RESET ROLE;
INSERT INTO public.trip_members (trip_id, user_id, role, status, is_lead) VALUES
  (pg_temp.id('atrip'), pg_temp.id('client'), 'participant', 'active', true),
  (pg_temp.id('atrip'), pg_temp.id('editor'), 'editor', 'active', false),
  (pg_temp.id('atrip'), pg_temp.id('pending'), 'participant', 'pending', false);
INSERT INTO public.checklist_items (trip_id, title, is_shared, created_by) VALUES (pg_temp.id('atrip'), 'pack', true, pg_temp.id('client'));

INSERT INTO public.documents (trip_id, name, storage_path, uploaded_by) VALUES
  (pg_temp.id('atrip'), 'voucher', pg_temp.id('agent') || '/a.pdf', pg_temp.id('agent')),
  (pg_temp.id('atrip'), 'gone', pg_temp.id('agent') || '/b.pdf', pg_temp.id('agent'));
INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('trip-docs', pg_temp.id('agent') || '/a.pdf', pg_temp.id('agent'));
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT pg_temp.check('during the pilot: the agent replaces their own file',
  pg_temp.try($q$UPDATE storage.objects SET metadata = '{}' WHERE bucket_id = 'trip-docs'$q$) = 1);
RESET ROLE;

-- The day after -------------------------------------------------------------------------------------
UPDATE public.agent_accounts SET pilot_ends_on = (now() AT TIME ZONE 'Asia/Jerusalem')::date - 1 WHERE user_id = pg_temp.id('agent');
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT pg_temp.check('blocked agent: told so, with the date links stay open to',
  (my_agent_plan() ->> 'blocked')::boolean
  AND (my_agent_plan() ->> 'links_until')::date = (now() AT TIME ZONE 'Asia/Jerusalem')::date + 59);
SELECT pg_temp.check('blocked agent: still reads the trip, its client and their own chat',
  (SELECT count(*) FROM trips WHERE id = pg_temp.id('atrip')) = 1 AND (SELECT count(*) FROM trip_clients) = 1
  AND (SELECT count(*) FROM trip_chat_messages) = 1);
SELECT pg_temp.check('blocked agent: cannot create a trip',
  pg_temp.try(format('INSERT INTO trips (user_id, title, destination) VALUES (%L, ''n'', ''Rome'')', pg_temp.id('agent'))) = -1);
SELECT pg_temp.check('blocked agent: cannot create a template or a sample either',
  pg_temp.try(format('INSERT INTO trips (user_id, title, destination, is_template) VALUES (%L, ''n'', ''Rome'', true)', pg_temp.id('agent'))) = -1
  AND pg_temp.try(format('INSERT INTO trips (user_id, title, destination, is_sample) VALUES (%L, ''n'', ''Rome'', true)', pg_temp.id('agent'))) = -1);
SELECT pg_temp.check('blocked agent: cannot edit the trip or its sharing', pg_temp.try('UPDATE trips SET title = ''x''') = 0);
SELECT pg_temp.check('blocked agent: cannot add a flight, a stay or an update',
  pg_temp.try(format('INSERT INTO flights (trip_id) VALUES (%L)', pg_temp.id('atrip'))) = -1
  AND pg_temp.try(format('INSERT INTO stays (trip_id, hotel_name) VALUES (%L, ''h'')', pg_temp.id('atrip'))) = -1
  AND pg_temp.try(format('INSERT INTO trip_updates (trip_id, title) VALUES (%L, ''u'')', pg_temp.id('atrip'))) = -1);
SELECT pg_temp.check('blocked agent: cannot change the client', pg_temp.try('UPDATE trip_clients SET client_name = ''x''') = -1);
SELECT pg_temp.check('blocked agent: cannot create a link',
  pg_temp.try(format('INSERT INTO trip_invites (trip_id, role) VALUES (%L, ''viewer'')', pg_temp.id('atrip'))) = -1);
SELECT pg_temp.check('blocked agent: cannot change a live link', pg_temp.try('UPDATE trip_invites SET token = ''another-token''') = -1);
SELECT pg_temp.check('blocked agent: cannot replace the file of a sent document, nor upload one in its place',
  pg_temp.try($q$UPDATE storage.objects SET metadata = '{}' WHERE bucket_id = 'trip-docs'$q$) < 1
  AND pg_temp.try(format($q$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('trip-docs', %L, %L)$q$,
                         pg_temp.id('agent') || '/b.pdf', pg_temp.id('agent'))) = -1);
SELECT pg_temp.check('blocked agent: AI is refused, with and without a trip',
  my_ai_blocked() AND my_ai_blocked(pg_temp.id('atrip')));
SELECT pg_temp.check('blocked agent: can still turn a link off, approve a joiner and delete the trip',
  pg_temp.try('UPDATE trip_invites SET revoked_at = now()') = 1
  AND pg_temp.try('UPDATE trip_members SET status = ''active'' WHERE status = ''pending''') = 1
  AND pg_temp.try('DELETE FROM trips') = 1);

-- The client during the grace period ------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('client'));
SELECT pg_temp.check('client: reads the trip', (SELECT count(*) FROM trips WHERE id = pg_temp.id('atrip')) = 1 AND trip_locked(pg_temp.id('atrip')));
SELECT pg_temp.check('client: the trip is read-only', pg_temp.try('UPDATE checklist_items SET is_done = true') = 0);
SELECT pg_temp.check('client: the lead still gets the link that exists but cannot issue a new one',
  (lead_group_link(pg_temp.id('atrip')) ->> 'token') = 'agent-group-token'
  AND pg_temp.try(format('SELECT lead_rotate_group_link(%L)', pg_temp.id('atrip'))) = -1);
SELECT pg_temp.check('client: AI on this trip is refused, on their own it is not',
  my_ai_blocked(pg_temp.id('atrip')) AND NOT my_ai_blocked());
SELECT pg_temp.login(pg_temp.id('editor'));
SELECT pg_temp.check('an editor member cannot edit for the agent',
  pg_temp.try(format('UPDATE trips SET title = ''x'' WHERE id = %L', pg_temp.id('atrip'))) = 0);
SELECT pg_temp.check('the same editor still edits another person''s trip',
  pg_temp.try(format('UPDATE trips SET title = ''x'' WHERE id = %L', pg_temp.id('trip'))) = 1);
SELECT pg_temp.login_anon();
SELECT pg_temp.check('visitor: the sent link still opens, with the agency''s trip',
  (get_shared_trip('agent-slug-0123456789') -> 'trip' ->> 'title') = 'Client trip'
  AND invite_preview('agent-group-token') IS NOT NULL);
SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('traveller: can still join by a link that was already sent',
  pg_temp.try('SELECT accept_trip_invite(''agent-group-token'')') = 1);
SELECT pg_temp.check('stranger: learns nothing about whether a trip is locked', NOT trip_locked(pg_temp.id('atrip')));

-- When the link closes: whichever comes first -------------------------------------------------------------
RESET ROLE;
CREATE FUNCTION pg_temp.link_open(ended_days_ago INT, trip_end DATE) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.agent_accounts SET pilot_ends_on = (now() AT TIME ZONE 'Asia/Jerusalem')::date - ended_days_ago
   WHERE user_id = pg_temp.id('agent');
  UPDATE public.trips SET start_date = NULL, end_date = trip_end WHERE id = pg_temp.id('atrip');
  RETURN public.get_shared_trip('agent-slug-0123456789') IS NOT NULL;
END $$;
SELECT pg_temp.check('open on day 60 after the pilot', pg_temp.link_open(60, current_date + 100));
SELECT pg_temp.check('closed on day 61, though the trip goes on', NOT pg_temp.link_open(61, current_date + 100));
SELECT pg_temp.check('closed when the trip is over, though 60 days have not passed', NOT pg_temp.link_open(5, current_date - 2));
SELECT pg_temp.check('open on the trip''s last day', pg_temp.link_open(5, current_date));
SELECT pg_temp.check('a trip without dates gets the 60 days', pg_temp.link_open(60, NULL) AND NOT pg_temp.link_open(61, NULL));
SELECT pg_temp.check('during the pilot a finished trip''s link stays open, as before', pg_temp.link_open(0, current_date - 30));

-- After it closed
SELECT pg_temp.link_open(61, current_date + 100);
SELECT pg_temp.login_anon();
SELECT pg_temp.check('closed: no join page either', invite_preview('agent-group-token') IS NULL);
SELECT pg_temp.login(pg_temp.id('stranger'));
DO $$ BEGIN
  PERFORM public.accept_trip_invite('agent-group-token');
  RAISE EXCEPTION 'FAIL: closed: a new person joined';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok   closed: nobody new joins';
END $$;
SELECT pg_temp.login(pg_temp.id('client'));
SELECT pg_temp.check('closed: a member who already joined keeps reading',
  (SELECT count(*) FROM trips WHERE id = pg_temp.id('atrip')) = 1
  AND (accept_trip_invite('agent-group-token') ->> 'status') = 'active');

-- Closing the public page stays in the agent's hands, and only closes ------------------------------------------
SELECT pg_temp.check('client: cannot close the agent''s page',
  pg_temp.try(format('SELECT stop_trip_sharing(%L)', pg_temp.id('atrip'))) = -1);
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT public.stop_trip_sharing(pg_temp.id('atrip'));
SELECT pg_temp.check('blocked agent: cannot open the page again once closed',
  pg_temp.try('UPDATE trips SET is_shared = true') = 0);
RESET ROLE;
SELECT pg_temp.check('blocked agent: closed the public page', (SELECT NOT is_shared FROM trips WHERE id = pg_temp.id('atrip')));
UPDATE public.trips SET is_shared = true WHERE id = pg_temp.id('atrip');

-- Paying, or other terms, opens everything again ------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('admin'));
SELECT public.admin_set_agent_plan(pg_temp.id('agent'), 'paid');
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT pg_temp.check('paid: edits, creates and sends again',
  can_edit_trip(pg_temp.id('atrip')) AND NOT my_ai_blocked()
  AND pg_temp.try(format('INSERT INTO trips (user_id, title, destination) VALUES (%L, ''n'', ''Rome'')', pg_temp.id('agent'))) = 1
  AND get_shared_trip('agent-slug-0123456789') IS NOT NULL);
SELECT pg_temp.login(pg_temp.id('admin'));
SELECT public.admin_set_agent_plan(pg_temp.id('agent'), 'custom');
SELECT pg_temp.check('custom: not blocked', (SELECT NOT blocked FROM admin_list_agents() WHERE user_id = pg_temp.id('agent')));

-- Suspending does not lift the block (the account would otherwise become a private one) ----------------------
SELECT public.admin_set_agent_plan(pg_temp.id('agent'), 'pilot', (now() AT TIME ZONE 'Asia/Jerusalem')::date - 1);
SELECT public.admin_decide_agent(pg_temp.id('agent'), false);
SELECT pg_temp.login(pg_temp.id('agent'));
SELECT pg_temp.check('suspended after the pilot: still blocked, and asking again changes nothing',
  my_ai_blocked() AND public.request_agent_access('Agency', NULL) = 'suspended' AND my_ai_blocked());

-- An admin with an old pilot row, and ordinary people ----------------------------------------------------------
RESET ROLE;
INSERT INTO public.agent_accounts (user_id, status, agency_name, terms, pilot_ends_on) VALUES
  (pg_temp.id('admin'), 'active', 'Admin', 'pilot', '2026-01-01'),
  (pg_temp.id('viewer'), 'pending', 'Asked once', 'pilot', NULL);
SELECT pg_temp.check('an admin is never blocked', NOT public.agent_blocked(pg_temp.id('admin')));
SELECT pg_temp.check('someone whose request was never approved is not blocked', NOT public.agent_blocked(pg_temp.id('viewer')));
UPDATE public.trips SET end_date = '2026-01-05', start_date = '2026-01-01' WHERE id = pg_temp.id('trip');
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('ordinary owner: no plan, no lock, edits, creates links and uses AI as before',
  my_agent_plan() IS NULL AND NOT trip_locked(pg_temp.id('trip')) AND NOT my_ai_blocked(pg_temp.id('trip'))
  AND pg_temp.try('UPDATE trips SET title = ''x''') = 1
  AND pg_temp.try(format('INSERT INTO trip_invites (trip_id, role) VALUES (%L, ''viewer'')', pg_temp.id('trip'))) = 1);
SELECT pg_temp.check('ordinary owner: uploads as before',
  pg_temp.try(format($q$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('trip-docs', %L, %L)$q$,
                     pg_temp.id('owner') || '/o.pdf', pg_temp.id('owner'))) = 1);
SELECT pg_temp.login_anon();
SELECT pg_temp.check('ordinary owner: a link to a finished trip still opens', get_shared_trip('test-slug-0123456789') IS NOT NULL);
