-- The private AI pool (migration 030): today's spend of everyone who isn't an
-- active agent. Agents' spend must not be in it, so a busy private day can't
-- stop AI for the agencies — and nothing older than today counts.

INSERT INTO auth.users (id, email, aud, role, is_anonymous) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'pool-agent@test.local',     'authenticated', 'authenticated', false),
  ('00000000-0000-0000-0000-0000000000e2', 'pool-suspended@test.local', 'authenticated', 'authenticated', false),
  ('00000000-0000-0000-0000-0000000000e3', 'pool-pending@test.local',   'authenticated', 'authenticated', false);
INSERT INTO ids VALUES
  ('pool_agent',     '00000000-0000-0000-0000-0000000000e1'),
  ('pool_suspended', '00000000-0000-0000-0000-0000000000e2'),
  ('pool_pending',   '00000000-0000-0000-0000-0000000000e3');
INSERT INTO public.user_roles (user_id, role) VALUES (pg_temp.id('pool_agent'), 'agent');
INSERT INTO public.agent_accounts (user_id, status, agency_name) VALUES
  (pg_temp.id('pool_agent'), 'active', 'Pool Agency'),
  (pg_temp.id('pool_suspended'), 'suspended', 'Gone Agency'),
  (pg_temp.id('pool_pending'), 'pending', 'Waiting Agency');

-- Clean slate for today, then known amounts.
DELETE FROM public.agent_runs;
INSERT INTO public.agent_runs (user_id, kind, cost_usd, created_at) VALUES
  (pg_temp.id('owner'),          'ask',                1.50, now()),
  (pg_temp.id('demo'),           'ask',                0.50, now()),
  (pg_temp.id('pool_suspended'), 'ask',                0.25, now()),
  (pg_temp.id('pool_pending'),   'generate_itinerary', 0.20, now()),
  (pg_temp.id('pool_agent'),     'generate_itinerary', 3.00, now()),
  (pg_temp.id('owner'),          'ask',                9.00, date_trunc('day', now()) - interval '1 minute'),
  (pg_temp.id('owner'),          'google_place_photo', 0,    now());

SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('pool: private + demo + suspended + pending agents today, no active agent, no yesterday',
  public.private_daily_cost_usd() = 2.45);
SELECT pg_temp.check('pool: the app-wide total still includes the agent',
  public.app_agent_daily_cost_usd() = 5.45);
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('pool_agent'));
SELECT pg_temp.check('pool: an agent may read it too (one number, nobody''s rows)',
  public.private_daily_cost_usd() = 2.45);
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('demo'), true);
SELECT pg_temp.check('pool: a demo visitor (authenticated, anonymous) can read it — the functions call it with their JWT',
  public.private_daily_cost_usd() = 2.45);
RESET ROLE;

-- An agent losing the role (but keeping an "active" row) counts as private.
DELETE FROM public.user_roles WHERE user_id = pg_temp.id('pool_agent') AND role = 'agent';
SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('pool: role and account must both be in place to stay out of it',
  public.private_daily_cost_usd() = 5.45);
RESET ROLE;

SELECT pg_temp.login_anon();
SELECT pg_temp.check('anon: cannot call private_daily_cost_usd',
  pg_temp.try('SELECT public.private_daily_cost_usd()') = -1);
RESET ROLE;

-- Cost holds (#78): ask / generate insert a status 'pending' row with the
-- estimated cost BEFORE they read the caps, so requests running in parallel see
-- each other. Every cap must count a pending hold like a finished run, and the
-- caller must not be able to delete or shrink a hold, or erase the length
-- refusals the scans count (generate/cost-hold.ts), with their own JWT.
DELETE FROM public.agent_runs;
INSERT INTO public.user_roles (user_id, role) VALUES (pg_temp.id('pool_agent'), 'agent');
INSERT INTO public.agent_runs (user_id, kind, cost_usd, status, error_message, created_at) VALUES
  (pg_temp.id('owner'),      'generate_voucher', 0.30, 'pending', NULL, now()),
  (pg_temp.id('owner'),      'ask',              0.10, 'ok',      NULL, now()),
  (pg_temp.id('owner'),      'generate_voucher', 0,    'error',   'too_long: status=200 tokens=120000', now()),
  (pg_temp.id('demo'),       'ask',              0.02, 'pending', NULL, now()),
  (pg_temp.id('pool_agent'), 'generate_agenda',  0.40, 'pending', NULL, now());

SELECT pg_temp.login(pg_temp.id('owner'));
SELECT pg_temp.check('hold: my daily spend counts my own pending hold',
  public.my_agent_daily_cost_usd() = 0.40);
SELECT pg_temp.check('hold: the app-wide total counts every pending hold',
  public.app_agent_daily_cost_usd() = 0.82);
SELECT pg_temp.check('hold: the private pool counts private and demo holds, not the agent''s',
  public.private_daily_cost_usd() = 0.42);
SELECT pg_temp.check('hold: owner cannot delete their pending hold',
  pg_temp.try($q$DELETE FROM public.agent_runs WHERE status = 'pending'$q$) IN (-1, 0));
SELECT pg_temp.check('hold: owner cannot shrink their pending hold',
  pg_temp.try($q$UPDATE public.agent_runs SET cost_usd = 0 WHERE status = 'pending'$q$) IN (-1, 0));
SELECT pg_temp.check('hold: owner cannot erase their length refusals',
  pg_temp.try($q$DELETE FROM public.agent_runs WHERE error_message LIKE 'too_long:%'$q$) IN (-1, 0));
SELECT pg_temp.check('hold: owner cannot rewrite a refusal into something the limiter ignores',
  pg_temp.try($q$UPDATE public.agent_runs SET error_message = 'x' WHERE status = 'error'$q$) IN (-1, 0));
SELECT pg_temp.check('hold: owner cannot add a usage row of their own',
  pg_temp.try($q$INSERT INTO public.agent_runs (user_id, kind, cost_usd) VALUES (auth.uid(), 'ask', 0)$q$) = -1);
RESET ROLE;
SELECT pg_temp.check('hold: after those attempts every hold and refusal is still there at full cost',
  (SELECT count(*) FROM public.agent_runs) = 5
  AND (SELECT sum(cost_usd) FROM public.agent_runs) = 0.82
  AND (SELECT count(*) FROM public.agent_runs WHERE error_message LIKE 'too_long:%') = 1);

SELECT pg_temp.login(pg_temp.id('demo'), true);
SELECT pg_temp.check('hold: a demo visitor''s day counts their pending hold',
  public.my_agent_daily_cost_usd() = 0.02);
SELECT pg_temp.check('hold: the demo pool counts a demo hold',
  public.anon_agent_daily_cost_usd() = 0.02);
SELECT pg_temp.check('hold: a demo visitor cannot delete their pending hold',
  pg_temp.try($q$DELETE FROM public.agent_runs WHERE user_id = auth.uid()$q$) IN (-1, 0));
SELECT pg_temp.check('hold: a demo visitor cannot shrink their pending hold',
  pg_temp.try($q$UPDATE public.agent_runs SET cost_usd = 0 WHERE user_id = auth.uid()$q$) IN (-1, 0));
RESET ROLE;

SELECT pg_temp.login(pg_temp.id('pool_agent'));
SELECT pg_temp.check('hold: an agent''s day counts their pending hold',
  public.my_agent_daily_cost_usd() = 0.40);
SELECT pg_temp.check('hold: an agent''s month counts their pending hold',
  (public.my_agent_limits() ->> 'month_cost_usd')::numeric = 0.40);
SELECT pg_temp.check('hold: an agent cannot delete their pending hold',
  pg_temp.try($q$DELETE FROM public.agent_runs WHERE user_id = auth.uid()$q$) IN (-1, 0));
RESET ROLE;
SELECT pg_temp.check('hold: the demo and agent holds are still there, at full cost',
  (SELECT count(*) FROM public.agent_runs WHERE status = 'pending') = 3
  AND (SELECT sum(cost_usd) FROM public.agent_runs WHERE status = 'pending') = 0.72);
