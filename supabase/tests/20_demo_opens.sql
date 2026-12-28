-- Sample-trip opens by link code (migration 033).
INSERT INTO auth.users (id, email, aud, role, is_anonymous) VALUES
  ('00000000-0000-0000-0000-0000000000ad', 'admin@test.local', 'authenticated', 'authenticated', false);
INSERT INTO ids VALUES ('admin', '00000000-0000-0000-0000-0000000000ad');
INSERT INTO public.user_roles (user_id, role) VALUES (pg_temp.id('admin'), 'admin');
DELETE FROM public.demo_opens;

-- A visitor without a session ------------------------------------------------------
SELECT pg_temp.login_anon();
SELECT public.record_demo_open('wave1-agency-a');
SELECT public.record_demo_open(' Wave1-Agency-A ');
SELECT public.record_demo_open('dana@example.com');
SELECT public.record_demo_open('050-1234567');
SELECT public.record_demo_open(NULL);
SELECT public.record_demo_open();
SELECT pg_temp.check('visitor: cannot read opens', pg_temp.try('SELECT * FROM demo_opens') = -1);
SELECT pg_temp.check('visitor: cannot write the table directly',
  pg_temp.try($q$INSERT INTO demo_opens (source) VALUES ('wave1-x')$q$) = -1);
SELECT pg_temp.check('visitor: cannot open the report', pg_temp.try('SELECT * FROM admin_demo_opens(30)') = -1);

RESET ROLE;
SELECT pg_temp.check('the code is stored in lower case, both opens',
  (SELECT count(*) FROM demo_opens WHERE source = 'wave1-agency-a') = 2);
SELECT pg_temp.check('an email, a phone and no code are stored only as direct',
  (SELECT count(*) FROM demo_opens WHERE source = 'direct') = 4 AND (SELECT count(*) FROM demo_opens) = 6);

-- The report -------------------------------------------------------------------------
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('user: cannot open the report', pg_temp.try('SELECT * FROM admin_demo_opens(30)') = -1);
SELECT pg_temp.check('user: cannot read opens', pg_temp.try('SELECT * FROM demo_opens') = -1);
SELECT pg_temp.login(pg_temp.id('admin'));
SELECT pg_temp.check('admin: sees the code, the count and when',
  (SELECT opens = 2 AND last_opened_at > now() - interval '1 minute' FROM admin_demo_opens(30) WHERE source = 'wave1-agency-a'));

-- Flood ------------------------------------------------------------------------------
RESET ROLE;
INSERT INTO public.demo_opens (source) SELECT 'wave1-flood' FROM generate_series(1, 199);
SELECT pg_temp.login_anon();
SELECT public.record_demo_open('wave1-flood');
SELECT public.record_demo_open('wave1-flood');
SELECT public.record_demo_open('wave1-other');
RESET ROLE;
SELECT pg_temp.check('one code stops at 200 a day', (SELECT count(*) FROM demo_opens WHERE source = 'wave1-flood') = 200);
SELECT pg_temp.check('a full code does not stop another', EXISTS (SELECT 1 FROM demo_opens WHERE source = 'wave1-other'));
INSERT INTO public.demo_opens (source) SELECT 'bulk-' || (i % 20) FROM generate_series(1, 2000) i;
SELECT pg_temp.login_anon();
SELECT public.record_demo_open('wave1-late');
RESET ROLE;
SELECT pg_temp.check('all codes together stop at 2,000 a day', NOT EXISTS (SELECT 1 FROM demo_opens WHERE source = 'wave1-late'));
