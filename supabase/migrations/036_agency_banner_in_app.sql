-- ============================================================================
-- 036 — The agency banner after joining: the join page and the trip's home screen
--
-- 035 shows an agency's banner on the public page only, so the brand vanished as
-- soon as a traveller joined. The same switch now covers two more screens:
-- 1. agency_banner_of(owner): agency_branding() (023/035), but only while the
--    agent's banner is on. Internal; nobody calls it directly.
-- 2. trip_agency_banner(trip): the same for whoever may open the trip (the home screen).
-- 3. invite_preview also returns `agency` (the join page). The rest is as in 034.
--
-- No banner → null, so the screens stay as they are for every other agency and
-- for private users. Idempotent. Paste into the SQL Editor after 035, before the
-- site is deployed (the old site ignores the new field, so there is no rush).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.agency_banner_of(_owner UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b FROM public.agency_branding(_owner) AS b WHERE b -> 'banner' = 'true'::jsonb
$$;
REVOKE EXECUTE ON FUNCTION public.agency_banner_of(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trip_agency_banner(_trip_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.agency_banner_of(t.user_id)
  FROM public.trips t
  WHERE t.id = _trip_id AND public.can_view_trip(t.id)
$$;
REVOKE EXECUTE ON FUNCTION public.trip_agency_banner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trip_agency_banner(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.invite_preview(p_token TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'title', t.title, 'destination', t.destination, 'start_date', t.start_date,
    'end_date', t.end_date, 'cover_emoji', t.cover_emoji, 'role', i.role,
    'grants_lead', i.grants_lead, 'lead_email_hint', public.mask_email(i.lead_email),
    'agency', public.agency_banner_of(t.user_id)
  )
  FROM public.trip_invites i JOIN public.trips t ON t.id = i.trip_id
  WHERE i.token = p_token AND i.revoked_at IS NULL
    AND public.client_link_open(t.user_id, t.end_date)
$$;

-- Check: must return zero rows -----------------------------------------------------
SELECT 'missing in ' || f AS kind, part AS name
FROM (VALUES
  ('public.agency_banner_of(uuid)',   'agency_branding'),
  ('public.trip_agency_banner(uuid)', 'can_view_trip'),
  ('public.trip_agency_banner(uuid)', 'agency_banner_of'),
  ('public.invite_preview(text)',     'agency_banner_of'),
  ('public.invite_preview(text)',     'client_link_open'),
  ('public.invite_preview(text)',     'revoked_at IS NULL'),
  ('public.invite_preview(text)',     'mask_email')
) AS c(f, part)
WHERE position(part IN pg_get_functiondef(f::regprocedure)) = 0
UNION ALL
SELECT 'callable by ' || r, f
FROM (VALUES ('anon', 'public.agency_banner_of(uuid)'), ('authenticated', 'public.agency_banner_of(uuid)'),
             ('anon', 'public.trip_agency_banner(uuid)')) AS c(r, f)
WHERE has_function_privilege(r, f, 'EXECUTE')
UNION ALL
SELECT 'not callable by ' || r, f
FROM (VALUES ('authenticated', 'public.trip_agency_banner(uuid)'), ('anon', 'public.invite_preview(text)'),
             ('authenticated', 'public.invite_preview(text)')) AS c(r, f)
WHERE NOT has_function_privilege(r, f, 'EXECUTE')
UNION ALL
SELECT 'grant to anon', table_name || ' ' || privilege_type
FROM information_schema.role_table_grants WHERE grantee = 'anon' AND table_schema = 'public';
