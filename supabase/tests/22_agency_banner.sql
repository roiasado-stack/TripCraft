-- Agency banner + slogan (migration 035): the agent's own switch and text, shown only on an
-- ACTIVE agent's brochure, with the slogan's limits enforced by the table itself.

INSERT INTO auth.users (id, email, aud, role, is_anonymous) VALUES
  ('00000000-0000-0000-0000-0000000000e5', 'banner-agent@test.local', 'authenticated', 'authenticated', false),
  ('00000000-0000-0000-0000-0000000000e6', 'banner-susp@test.local',  'authenticated', 'authenticated', false);
INSERT INTO ids VALUES
  ('banner_agent', '00000000-0000-0000-0000-0000000000e5'),
  ('banner_susp',  '00000000-0000-0000-0000-0000000000e6');
INSERT INTO public.user_roles (user_id, role) VALUES
  (pg_temp.id('banner_agent'), 'agent'), (pg_temp.id('banner_susp'), 'agent');
INSERT INTO public.agent_accounts (user_id, status, agency_name) VALUES
  (pg_temp.id('banner_agent'), 'active',    'Banner Travel'),
  (pg_temp.id('banner_susp'),  'suspended', 'Suspended Travel');
INSERT INTO public.profiles (id) VALUES
  (pg_temp.id('banner_agent')), (pg_temp.id('banner_susp')), (pg_temp.id('owner')), (pg_temp.id('stranger'))
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.trips (user_id, title, destination, is_shared, share_slug) VALUES
  (pg_temp.id('banner_agent'), 'Banner trip', 'Rome',  true, 'banner-slug-0123456789'),
  (pg_temp.id('banner_susp'),  'Susp trip',   'Paris', true, 'bannersusp-0123456789');

-- Default: nothing changes for an existing agency ------------------------------------
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: the banner is off until the agent turns it on',
  public.get_shared_trip('banner-slug-0123456789') #> '{agency,banner}' = 'false'::jsonb
  AND public.get_shared_trip('banner-slug-0123456789') #> '{agency,slogan}' = 'null'::jsonb);
RESET ROLE;

-- The agent sets both on their own profile ---------------------------------------------
SELECT pg_temp.login(pg_temp.id('banner_agent'));
SELECT pg_temp.check('agent: can save a slogan with the banner off',
  pg_temp.try(format('UPDATE public.profiles SET agency_slogan = %L WHERE id = %L',
    'Luxury Travel & Experiences', pg_temp.id('banner_agent'))) = 1);
UPDATE public.profiles SET agency_slogan = 'Luxury Travel & Experiences' WHERE id = pg_temp.id('banner_agent'); -- try() undoes its statement
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: a slogan saved with the banner off is not public',
  public.get_shared_trip('banner-slug-0123456789')::text NOT LIKE '%Luxury%');
RESET ROLE;
SELECT pg_temp.login(pg_temp.id('banner_agent'));
SELECT pg_temp.check('agent: can turn the banner on',
  pg_temp.try(format('UPDATE public.profiles SET agency_banner = true WHERE id = %L', pg_temp.id('banner_agent'))) = 1);
UPDATE public.profiles SET agency_banner = true WHERE id = pg_temp.id('banner_agent');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: banner on → the brochure carries the slogan and the approved name',
  public.get_shared_trip('banner-slug-0123456789') #>> '{agency,slogan}' = 'Luxury Travel & Experiences'
  AND public.get_shared_trip('banner-slug-0123456789') #> '{agency,banner}' = 'true'::jsonb
  AND public.get_shared_trip('banner-slug-0123456789') #>> '{agency,name}' = 'Banner Travel');
RESET ROLE;

-- Nobody else ----------------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('stranger'));
SELECT pg_temp.check('another user: cannot change the agent''s slogan',
  pg_temp.try(format('UPDATE public.profiles SET agency_slogan = %L WHERE id = %L', 'x', pg_temp.id('banner_agent'))) = 0);
RESET ROLE;

-- An ordinary user fills in the same fields themselves: their brochure stays as it was.
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('ordinary user: may write the fields on their own profile',
  pg_temp.try(format('UPDATE public.profiles SET agency_banner = true, agency_slogan = %L WHERE id = %L',
    'Fake Agency', pg_temp.id('owner'))) = 1);
UPDATE public.profiles SET agency_banner = true, agency_slogan = 'Fake Agency' WHERE id = pg_temp.id('owner');
RESET ROLE;
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: an ordinary user''s brochure has no agency, banner or slogan',
  jsonb_typeof(public.get_shared_trip('test-slug-0123456789') -> 'agency') = 'null'
  AND public.get_shared_trip('test-slug-0123456789')::text NOT LIKE '%Fake Agency%');
RESET ROLE;

UPDATE public.profiles SET agency_banner = true, agency_slogan = 'Suspended Slogan' WHERE id = pg_temp.id('banner_susp');
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: a suspended agent''s brochure has no banner or slogan',
  jsonb_typeof(public.get_shared_trip('bannersusp-0123456789') -> 'agency') = 'null'
  AND public.get_shared_trip('bannersusp-0123456789')::text NOT LIKE '%Suspended Slogan%');
RESET ROLE;

-- A pending agent, and a demo user holding the agent role: nothing is published.
INSERT INTO public.user_roles (user_id, role) VALUES
  (pg_temp.id('pending'), 'agent'), (pg_temp.id('demo'), 'agent') ON CONFLICT DO NOTHING;
INSERT INTO public.agent_accounts (user_id, status, agency_name) VALUES (pg_temp.id('pending'), 'pending', 'Pending Travel');
INSERT INTO public.profiles (id) VALUES (pg_temp.id('pending')), (pg_temp.id('demo')) ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET agency_banner = true, agency_slogan = 'Hidden Slogan'
WHERE id IN (pg_temp.id('pending'), pg_temp.id('demo'));
INSERT INTO public.trips (user_id, title, destination, is_shared, share_slug) VALUES
  (pg_temp.id('pending'), 'Pending trip', 'Oslo', true, 'bannerpend-0123456789');
UPDATE public.trips SET is_shared = true, share_slug = 'bannerdemo-0123456789' WHERE id = pg_temp.id('demo_trip');
SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: no agency or slogan on the brochure of a non-active agent: ' || s,
  jsonb_typeof(public.get_shared_trip(s) -> 'agency') = 'null'
  AND public.get_shared_trip(s)::text NOT LIKE '%Hidden Slogan%')
FROM unnest(ARRAY['bannerpend-0123456789', 'bannerdemo-0123456789']) AS s;
RESET ROLE;

-- What a slogan may hold --------------------------------------------------------------------
CREATE TEMP TABLE slogan_case (ok BOOLEAN, slogan TEXT) ON COMMIT DROP;
INSERT INTO slogan_case VALUES
  (true,  'חופשות יוקרה וחוויות'),
  (true,  'מטיילים איתכם מאז 1998. בכל העולם!'),
  (true,  repeat('א', 60)),
  (false, repeat('א', 61)),
  (false, ''),
  (false, ' leading space'),
  (false, E'two\nlines'),
  (false, 'book at evil.example'),
  (false, 'WWW.evil'),
  (false, 'https://x'),
  (false, 'טיול.קום'),
  (false, 'evil．com'),
  (false, 'me@agency'),
  (false, 'me＠agency'),
  (false, '050-123-4567'),
  (false, '０５０１２３４５６７'),
  (false, '٠٥٠١٢٣٤٥٦٧'),
  (false, U&'abc\202Edef'),
  (false, U&'zero\200Bwidth'),
  (true,  U&'\2764\FE0F חופשות'),
  (true,  'דירוג 4.95'),
  (false, U&'evil\FE0F.com'),
  (false, U&'evil.\FE0Fcom'),
  (false, U&'evil\034F.com'),
  (false, U&'evil\+0E0061.com'),
  (false, U&'caff\00E9.com'),
  (false, U&'evil.\0441\043E\043C'),
  (false, U&'evil\3002com'),
  (false, U&'\3164'),
  (false, U&'\2800');
GRANT SELECT ON slogan_case TO authenticated;
SELECT pg_temp.login(pg_temp.id('banner_agent'));
SELECT pg_temp.check((CASE WHEN ok THEN 'agent: slogan accepted: ' ELSE 'agent: slogan refused: ' END) || left(slogan, 30),
  pg_temp.try(format('UPDATE public.profiles SET agency_slogan = %L WHERE id = %L', slogan, pg_temp.id('banner_agent')))
    = CASE WHEN ok THEN 1 ELSE -1 END)
FROM slogan_case;
RESET ROLE;
