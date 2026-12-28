-- ============================================================================
-- 033 — Who opened the sample trip, by link
--       (docs/plans/2026-12-28-first-wave-p0.md, item 4)
--
-- A sample link sent to an agency carries a code, /sample-trip?src=wave1-name.
-- Opening the page calls record_demo_open(code); the admin monitoring screen
-- shows opens per code with the first and last time.
--
-- Stored: the code and the server's time. Never an IP address, a user, a device
-- or a user agent. The code's shape has no room for an email, and a code
-- without a letter (a phone number) is refused, and /privacy says a code can stand for the agency we sent it to.
--
-- demo_opens has no client grants. The anonymous write goes only through the
-- function, which refuses other shapes and stops at 200 opens a day per code
-- and 2,000 in all, so a script can't fill the table. Over a limit it returns
-- quietly: the visitor's page never depends on it.
--
-- Rows are deleted after 180 days, like app_opens (027).
-- Idempotent. Paste into the SQL Editor after 032. Deploy order: this → web.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.demo_opens (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source TEXT NOT NULL CHECK (source ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demo_opens_opened_idx ON public.demo_opens (opened_at);

ALTER TABLE public.demo_opens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_opens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.demo_opens TO service_role;

CREATE OR REPLACE FUNCTION public.record_demo_open(p_source TEXT DEFAULT 'direct')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  code TEXT := lower(btrim(coalesce(p_source, '')));
BEGIN
  IF code !~ '^[a-z0-9][a-z0-9_-]{1,39}$' OR code !~ '[a-z]' THEN code := 'direct'; END IF;
  -- Checked before the lock too, so a flood over the limit doesn't queue.
  IF (SELECT count(*) FROM public.demo_opens WHERE opened_at >= now() - interval '1 day') >= 2000 THEN RETURN; END IF;
  -- One at a time, or parallel calls would all read the same count.
  PERFORM pg_advisory_xact_lock(hashtext('record_demo_open'));
  IF (SELECT count(*) FROM public.demo_opens WHERE opened_at >= now() - interval '1 day') >= 2000
     OR (SELECT count(*) FROM public.demo_opens
          WHERE opened_at >= now() - interval '1 day' AND source = code) >= 200 THEN
    RETURN;
  END IF;
  INSERT INTO public.demo_opens (source) VALUES (code);
END;
$$;

-- Admin: opens per code over the last p_days, latest first. ----------------------
CREATE OR REPLACE FUNCTION public.admin_demo_opens(p_days INT DEFAULT 30)
RETURNS TABLE (source TEXT, opens INT, first_opened_at TIMESTAMPTZ, last_opened_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT o.source, count(*)::int, min(o.opened_at), max(o.opened_at)
  FROM public.demo_opens o
  WHERE o.opened_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 180)))
  GROUP BY o.source
  ORDER BY max(o.opened_at) DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.record_demo_open(text), public.admin_demo_opens(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_demo_open(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_demo_opens(int) TO authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('cleanup-demo-opens', '34 3 * * *',
  $$DELETE FROM public.demo_opens WHERE opened_at < now() - interval '180 days'$$);

-- Check: must return zero rows -----------------------------------------------------
SELECT 'demo_opens: RLS is off' AS problem, '' AS detail
FROM pg_class WHERE oid = 'public.demo_opens'::regclass AND NOT relrowsecurity
UNION ALL
SELECT 'demo_opens: client grant', r || ' has ' || p
FROM unnest(ARRAY['anon', 'authenticated']) AS r,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
WHERE has_table_privilege(r, 'public.demo_opens', p)
UNION ALL
SELECT 'demo_opens: unexpected policy', policyname
FROM pg_policies WHERE schemaname = 'public' AND tablename = 'demo_opens'
UNION ALL
SELECT 'demo_opens: unexpected column', column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'demo_opens' AND column_name NOT IN ('id', 'source', 'opened_at')
UNION ALL
SELECT 'record_demo_open: a visitor cannot call it', ''
WHERE NOT has_function_privilege('anon', 'public.record_demo_open(text)', 'EXECUTE')
UNION ALL
SELECT 'admin_demo_opens: callable by anon', ''
WHERE has_function_privilege('anon', 'public.admin_demo_opens(int)', 'EXECUTE')
UNION ALL
SELECT 'admin_demo_opens without the admin check', ''
WHERE pg_get_functiondef('public.admin_demo_opens(int)'::regprocedure) NOT LIKE '%has_role(auth.uid(), ''admin'')%';
