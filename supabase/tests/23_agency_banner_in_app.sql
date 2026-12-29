-- The agency banner after joining (migration 036): who gets it, and that nothing
-- changes with the banner off, for a suspended agent or on an ordinary user's trip.

INSERT INTO auth.users (id, email, aud, role, is_anonymous) VALUES
  ('00000000-0000-0000-0000-0000000000e7', 'inapp-agent@test.local', 'authenticated', 'authenticated', false);
INSERT INTO ids VALUES
  ('inapp_agent', '00000000-0000-0000-0000-0000000000e7'),
  ('inapp_trip',  '10000000-0000-0000-0000-0000000000e7');
INSERT INTO public.user_roles (user_id, role) VALUES (pg_temp.id('inapp_agent'), 'agent');
INSERT INTO public.agent_accounts (user_id, status, agency_name) VALUES (pg_temp.id('inapp_agent'), 'active', 'Banner Travel');
INSERT INTO public.profiles (id) VALUES (pg_temp.id('inapp_agent')), (pg_temp.id('owner')) ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET agency_slogan = 'Our Slogan', agency_color = '#1a2b3c' WHERE id = pg_temp.id('inapp_agent');
-- Not shared: the public page is closed, members and invited people still see the brand.
INSERT INTO public.trips (id, user_id, title, destination) VALUES
  (pg_temp.id('inapp_trip'), pg_temp.id('inapp_agent'), 'Agency trip', 'Rome');
INSERT INTO public.trip_members (trip_id, user_id, role, status) VALUES
  (pg_temp.id('inapp_trip'), pg_temp.id('viewer'),  'viewer', 'active'),
  (pg_temp.id('inapp_trip'), pg_temp.id('pending'), 'viewer', 'pending'),
  (pg_temp.id('inapp_trip'), pg_temp.id('removed'), 'viewer', 'removed');
INSERT INTO public.trip_invites (trip_id, role, token, requires_approval, created_by) VALUES
  (pg_temp.id('inapp_trip'), 'viewer', 'inapp-token', false, pg_temp.id('inapp_agent')),
  (pg_temp.id('inapp_trip'), 'editor', 'inapp-revoked', false, pg_temp.id('inapp_agent'));
UPDATE public.trip_invites SET revoked_at = now() WHERE token = 'inapp-revoked';

-- Banner off ------------------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('member: nothing while the banner is off', trip_agency_banner(pg_temp.id('inapp_trip')) IS NULL);
SELECT pg_temp.login_anon();
SELECT pg_temp.check('join page: nothing while the banner is off',
  jsonb_typeof(invite_preview('inapp-token') -> 'agency') = 'null');
RESET ROLE;

-- Banner on -------------------------------------------------------------------------------
UPDATE public.profiles SET agency_banner = true WHERE id = pg_temp.id('inapp_agent');
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('member: gets the approved name, colour and slogan, and nothing else',
  trip_agency_banner(pg_temp.id('inapp_trip')) = jsonb_build_object(
    'name', 'Banner Travel', 'color', '#1a2b3c', 'banner', true, 'slogan', 'Our Slogan', 'logo_path', null));
SELECT pg_temp.login(pg_temp.id('inapp_agent'));
SELECT pg_temp.check('agent: sees it on their own trip too',
  trip_agency_banner(pg_temp.id('inapp_trip')) ->> 'name' = 'Banner Travel');
SELECT pg_temp.login_anon();
SELECT pg_temp.check('join page: a visitor with the link sees the agency, before signing in',
  invite_preview('inapp-token') #>> '{agency,slogan}' = 'Our Slogan');
SELECT pg_temp.check('join page: a revoked link still shows nothing', invite_preview('inapp-revoked') IS NULL);
SELECT pg_temp.check('visitor: cannot ask by trip id',
  pg_temp.try(format('SELECT trip_agency_banner(%L)', pg_temp.id('inapp_trip'))) = -1);
RESET ROLE;

-- People who can't open the trip ------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('pending'));
SELECT pg_temp.check('waiting for approval: nothing by trip id', trip_agency_banner(pg_temp.id('inapp_trip')) IS NULL);
SELECT pg_temp.login(pg_temp.id('removed'));
SELECT pg_temp.check('removed member: nothing by trip id', trip_agency_banner(pg_temp.id('inapp_trip')) IS NULL);
SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('stranger: nothing by trip id', trip_agency_banner(pg_temp.id('inapp_trip')) IS NULL);
SELECT pg_temp.check('stranger: cannot ask about an account directly',
  pg_temp.try(format('SELECT agency_banner_of(%L)', pg_temp.id('inapp_agent'))) = -1);

-- An ordinary user turns the same switch on themselves: their trip stays as it was -----------
SELECT pg_temp.login(pg_temp.id('owner'));
UPDATE public.profiles SET agency_banner = true, agency_slogan = 'Fake Agency' WHERE id = pg_temp.id('owner');
SELECT pg_temp.check('ordinary user: no banner on their own trip', trip_agency_banner(pg_temp.id('trip')) IS NULL);
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('ordinary user: no banner for their members', trip_agency_banner(pg_temp.id('trip')) IS NULL);
SELECT pg_temp.login_anon();
SELECT pg_temp.check('ordinary user: no agency on their join page, and the rest is unchanged',
  jsonb_typeof(invite_preview('test-invite-token') -> 'agency') = 'null'
  AND invite_preview('test-invite-token') ->> 'role' = 'editor'
  AND invite_preview('test-invite-token') ->> 'title' = 'Test trip');
RESET ROLE;

-- Pilot ended: links stay open for 60 days, then the join page returns nothing (034) ---------
UPDATE public.agent_accounts SET terms = 'pilot', pilot_ends_on = public.israel_today() - 1 WHERE user_id = pg_temp.id('inapp_agent');
SELECT pg_temp.login_anon();
SELECT pg_temp.check('pilot just ended: an open link still shows the agency',
  invite_preview('inapp-token') #>> '{agency,name}' = 'Banner Travel');
RESET ROLE;
UPDATE public.agent_accounts SET pilot_ends_on = public.israel_today() - 61 WHERE user_id = pg_temp.id('inapp_agent');
SELECT pg_temp.login_anon();
SELECT pg_temp.check('links closed after the pilot: no preview and no agency', invite_preview('inapp-token') IS NULL);
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('pilot ended: an existing member still sees the banner',
  trip_agency_banner(pg_temp.id('inapp_trip')) ->> 'name' = 'Banner Travel');
RESET ROLE;

-- Suspended --------------------------------------------------------------------------------
UPDATE public.agent_accounts SET status = 'suspended' WHERE user_id = pg_temp.id('inapp_agent');
SELECT pg_temp.login(pg_temp.id('viewer'));
SELECT pg_temp.check('suspended agent: the banner is gone for members', trip_agency_banner(pg_temp.id('inapp_trip')) IS NULL);
RESET ROLE;
