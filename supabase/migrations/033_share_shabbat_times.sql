-- ============================================================================
-- 033 — Shabbat times on the share page
--       (docs/plans/2026-12-21-share-shabbat-times.md, approvals #135)
--
-- The owner can switch on "להציג זמני שבת", and /share/:slug then shows candle
-- lighting, havdalah and yom tov on the trip's days.
--
-- 1. trips.show_shabbat_times: the switch. Off for every existing and new trip, and
--    never derived from anything: a trip that turned it on by itself because a
--    participant keeps Shabbat would tell every link holder so. Same authority as
--    is_shared, in the same trigger (guard_trip_update, last defined in 018): only
--    the owner. A demo copy can't be shared, so it can't have this either, and
--    clone_showcase_trip (019) lists its columns, so a copy starts with it off.
--    Unsharing switches it off.
--
-- 2. trip_shabbat_times: one row per trip with the times and the destination and
--    dates they were computed for. Written only by the `ask` Edge Function (service
--    role) when the owner asks for it. RLS on, no policies, no client grants: a
--    client that could write here could publish made-up candle-lighting times.
--
-- 3. get_shared_trip (last defined in 032, otherwise unchanged) adds a `shabbat` key
--    only when the switch is on AND the row still matches the trip's destination and
--    dates. In every other case the key is absent, so "off", "never fetched" and "the
--    trip changed since" look the same to a visitor and old times are never shown.
--    The page never calls Hebcal, a geocoder or a model.
--
-- Idempotent. Paste into the SQL Editor after 032.
-- Deploy order: this migration → the `ask` function → web.
-- ============================================================================

-- 1. The switch -----------------------------------------------------------------
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS show_shabbat_times BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.guard_trip_update()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'trip owner cannot change' USING ERRCODE = '42501';
    END IF;
    IF auth.uid() IS NOT NULL AND OLD.user_id <> auth.uid()
       AND (NEW.is_shared IS DISTINCT FROM OLD.is_shared
            OR NEW.share_slug IS DISTINCT FROM OLD.share_slug
            OR NEW.is_showcase IS DISTINCT FROM OLD.is_showcase
            OR NEW.show_shabbat_times IS DISTINCT FROM OLD.show_shabbat_times) THEN
      RAISE EXCEPTION 'only the owner can change sharing' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- A showcase is a public trip; once the owner unshares it, it stops being one. The
  -- Shabbat times go off with it, so sharing again never publishes them unasked.
  IF NOT NEW.is_shared THEN
    NEW.is_showcase := false;
    NEW.show_shabbat_times := false;
  END IF;
  IF public.is_anon_user() AND (NEW.is_shared OR NEW.is_showcase) THEN
    RAISE EXCEPTION 'demo trips cannot be shared' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND public.is_anon_user()
     AND (SELECT count(*) FROM public.trips WHERE user_id = auth.uid()) >= 3 THEN
    RAISE EXCEPTION 'demo trip limit reached' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- 2. The times --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_shabbat_times (
  trip_id UUID PRIMARY KEY REFERENCES public.trips(id) ON DELETE CASCADE,
  -- What the times were computed for; get_shared_trip compares these with the trip.
  destination TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  -- [{date, candles, havdalah, holiday, holiday_en, restricted}], see ask/share-shabbat.ts.
  days JSONB NOT NULL CHECK (jsonb_typeof(days) = 'array'),
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.trip_shabbat_times ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_shabbat_times FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.trip_shabbat_times TO service_role;

-- 3. Share page payload (032) + Shabbat times ----------------------------------------
CREATE OR REPLACE FUNCTION public.get_shared_trip(p_slug TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'trip', jsonb_build_object(
      'id', t.id,
      'title', t.title,
      'destination', t.destination,
      'start_date', t.start_date,
      'end_date', t.end_date,
      'cover_emoji', t.cover_emoji,
      'guide_name', t.guide_name,
      'guide_phone', t.guide_phone,
      'photos_album_url', t.photos_album_url,
      'is_showcase', t.is_showcase,
      -- The hero photo, only when it's a Wikimedia image: image_url can be written
      -- through the API, and an arbitrary URL here would let a page owner log
      -- every visitor's IP with a tracking pixel.
      'image_url', CASE WHEN t.image_url ~ '^https://(upload|thumb)\.wikimedia\.org/' THEN t.image_url END
    ),
    -- Name, #rrggbb colour and own-folder logo path of an active agent owner; NULL otherwise.
    'agency', public.agency_branding(t.user_id),
    'flights', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'from_airport', f.from_airport, 'to_airport', f.to_airport,
        'airline', f.airline, 'flight_number', f.flight_number, 'depart_at', f.depart_at,
        'arrive_at', f.arrive_at, 'depart_local', f.depart_local, 'arrive_local', f.arrive_local,
        'from_tz', f.from_tz, 'to_tz', f.to_tz
      ) ORDER BY f.depart_at)
      FROM public.flights f WHERE f.trip_id = t.id
    ), '[]'::jsonb),
    'stays', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'hotel_name', s.hotel_name, 'address', s.address,
        'check_in', s.check_in, 'check_out', s.check_out, 'map_url', s.map_url
      ) ORDER BY s.check_in)
      FROM public.stays s WHERE s.trip_id = t.id
    ), '[]'::jsonb),
    'transfers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id,
        'kind', CASE WHEN x.kind = 'car_rental' THEN 'car_rental' ELSE 'transfer' END,
        'provider', CASE WHEN length(regexp_replace(normalize(x.provider, NFKC), '[^0-9٠-٩۰-۹[:digit:]]', '', 'g')) >= 7
                              OR normalize(x.provider, NFKC) ~ '@'
                         THEN NULL ELSE NULLIF(btrim(x.provider), '') END,
        'pickup_local', x.pickup_local,
        'return_local', CASE WHEN x.kind = 'car_rental' THEN x.return_local END
      ) ORDER BY x.pickup_local NULLS LAST, x.created_at)
      FROM public.transfers x WHERE x.trip_id = t.id
    ), '[]'::jsonb),
    'itinerary', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'day_date', i.day_date, 'start_time', i.start_time, 'title', i.title,
        'description', i.description, 'category', i.category, 'location', i.location,
        'map_url', i.map_url
      ) ORDER BY i.day_date, i.sort_order)
      FROM public.itinerary_items i WHERE i.trip_id = t.id
    ), '[]'::jsonb),
    'suggestions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', g.id, 'kind', g.kind, 'title', g.title, 'description', g.description,
        'location', g.location, 'map_url', g.map_url
      ) ORDER BY g.created_at)
      FROM public.suggestions g WHERE g.trip_id = t.id
    ), '[]'::jsonb),
    'updates', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', u.id, 'title', u.title, 'body', u.body, 'kind', u.kind,
        'is_pinned', u.is_pinned, 'created_at', u.created_at
      ) ORDER BY u.is_pinned DESC, u.created_at DESC)
      FROM public.trip_updates u WHERE u.trip_id = t.id
    ), '[]'::jsonb)
  )
  || COALESCE((
    SELECT jsonb_build_object('shabbat', jsonb_build_object('days', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', d ->> 'date', 'candles', d ->> 'candles', 'havdalah', d ->> 'havdalah',
        'holiday', d ->> 'holiday', 'holiday_en', d ->> 'holiday_en',
        'restricted', COALESCE((d ->> 'restricted')::boolean, false)
      ) ORDER BY d ->> 'date')
      FROM jsonb_array_elements(h.days) d
    ), '[]'::jsonb)))
    FROM public.trip_shabbat_times h
    WHERE t.show_shabbat_times AND h.trip_id = t.id
      AND h.destination = t.destination AND h.start_date = t.start_date AND h.end_date = t.end_date
  ), '{}'::jsonb)
  FROM public.trips t
  WHERE t.share_slug = p_slug AND t.is_shared = true AND length(p_slug) >= 12
$$;

REVOKE EXECUTE ON FUNCTION public.get_shared_trip(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_trip(text) TO anon, authenticated;

-- Check: must return zero rows -----------------------------------------------------
SELECT 'trips.show_shabbat_times is not NOT NULL DEFAULT false' AS problem, '' AS detail
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'show_shabbat_times'
                    AND is_nullable = 'NO' AND column_default = 'false')
UNION ALL
SELECT 'unshared trip with Shabbat times on', id::text
FROM public.trips WHERE show_shabbat_times AND NOT is_shared
UNION ALL
SELECT 'guard_trip_update does not protect show_shabbat_times', ''
WHERE pg_get_functiondef('public.guard_trip_update()'::regprocedure) NOT LIKE '%NEW.show_shabbat_times IS DISTINCT FROM%'
UNION ALL
SELECT 'trip_shabbat_times: RLS is off', ''
FROM pg_class WHERE oid = 'public.trip_shabbat_times'::regclass AND NOT relrowsecurity
UNION ALL
SELECT 'trip_shabbat_times: client privilege', r || ' ' || p
FROM unnest(ARRAY['anon', 'authenticated']) AS r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
WHERE has_table_privilege(r, 'public.trip_shabbat_times', p)
UNION ALL
SELECT 'trip_shabbat_times: unexpected policy', policyname
FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trip_shabbat_times'
UNION ALL
SELECT 'get_shared_trip: anon cannot execute it', ''
WHERE NOT has_function_privilege('anon', 'public.get_shared_trip(text)', 'EXECUTE')
UNION ALL
SELECT 'get_shared_trip: missing', needle
FROM unnest(ARRAY['t.show_shabbat_times', 'h.destination = t.destination', 'h.start_date = t.start_date',
                  'h.end_date = t.end_date', 'wikimedia', 'depart_local', 'pickup_local']) AS needle
WHERE position(needle IN pg_get_functiondef('public.get_shared_trip(text)'::regprocedure)) = 0
UNION ALL
SELECT 'get_shared_trip exposes', leak
FROM unnest(ARRAY['client_', 'booking_ref', 'seats', 'baggage', 'is_sample', '''notes''', '''participants''', '''documents''',
                  'preferences', 'x.phone', 'x.url', 'x.notes', 'pickup_location', 'dropoff_location', 'x.pickup_at', 'x.return_at']) AS leak
WHERE pg_get_functiondef('public.get_shared_trip(text)'::regprocedure) LIKE '%' || leak || '%'
UNION ALL
SELECT 'policy for anon', tablename || '.' || policyname
FROM pg_policies WHERE schemaname IN ('public', 'storage') AND 'anon' = ANY (roles)
UNION ALL
SELECT 'grant to anon', table_name || ' ' || privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'anon' AND table_schema = 'public';
