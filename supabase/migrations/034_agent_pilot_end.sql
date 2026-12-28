-- ============================================================================
-- 034 — What happens when an agent's pilot ends
--       (docs/plans/2026-12-28-first-wave-p0.md, item 5; Roi's decision, 2026-12-28)
--
-- An agent who doesn't move to a paid subscription when the 30-day pilot ends is
-- blocked at once from creating, editing and sending new links. A client's link
-- that was already sent stays readable until the trip ends or 60 days after the
-- pilot's end, whichever comes first.
--
-- 1. agent_accounts.terms: 'pilot' | 'paid' | 'custom', and pilot_ends_on, the
--    pilot's last day in Israel. The first approval sets it to today + 30.
--    'paid' and 'custom' are never blocked by this migration. Only an admin can
--    change either (admin_set_agent_plan); an agent can read their own row.
--    EXISTING ACCOUNTS: every account that was already decided becomes 'custom',
--    so no agent working today is blocked by running this. They were promised
--    different terms (three months, or a fixed price); set each one by hand.
-- 2. agent_blocked(user): on pilot terms and past the last day. Worked out from
--    the date on every check, so nothing has to run at midnight. An admin is
--    never blocked.
-- 3. Blocked means, for every trip the agent owns:
--    - can_edit_trip / can_participate_trip are false, for the agent and for
--      members: the whole trip is read-only. Reading stays (can_view_trip), and
--      so does the reader's own chat history.
--    - no new trip, by any route (trigger), no client details, no new, restored
--      or changed invite link (triggers, so the lead client's RPCs are covered).
--      Closing the public page (stop_trip_sharing), revoking a link, removing a member, approving someone who already asked
--      to join, and deleting a trip or the account still work.
--    - the Edge Functions ask and generate refuse (my_ai_blocked), including a
--      document scan that names no trip.
-- 4. client_link_open(owner, trip end): the grace period. get_shared_trip,
--    invite_preview, accept_trip_invite (new people) and clone_showcase_trip
--    follow it. The trip's last day counts until it is over everywhere on Earth,
--    because the client reads it at the destination. A trip without an end date
--    gets the 60 days. Members who already joined keep reading after that.
--
-- Nothing here reaches a trip whose owner has no agent account.
-- Idempotent. Paste into the SQL Editor after 033.
-- Deploy order: this migration → Edge Functions ask, generate → web.
-- ============================================================================

-- 1. Terms --------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'agent_accounts' AND column_name = 'terms') THEN
    ALTER TABLE public.agent_accounts
      ADD COLUMN terms TEXT NOT NULL DEFAULT 'pilot' CHECK (terms IN ('pilot', 'paid', 'custom')),
      ADD COLUMN pilot_ends_on DATE;
    -- First run only: running the file again must not turn a pilot into 'custom'.
    UPDATE public.agent_accounts SET terms = 'custom' WHERE status <> 'pending';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.israel_today()
RETURNS DATE LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date
$$;

-- 2. Who is blocked --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agent_blocked(_user_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.agent_accounts a
                 WHERE a.user_id = _user_id AND a.terms = 'pilot' AND a.pilot_ends_on < public.israel_today())
         AND NOT public.has_role(_user_id, 'admin')
$$;

-- True when the trip's owner is blocked. Callable by signed-in users: the policies below run as
-- the caller. It says nothing about a trip the caller can't see.
CREATE OR REPLACE FUNCTION public.trip_locked(_trip_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.trip_role(_trip_id) IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.trips t WHERE t.id = _trip_id AND public.agent_blocked(t.user_id))
$$;

-- What the agent's own screens show. NULL for anyone without an agent account.
CREATE OR REPLACE FUNCTION public.my_agent_plan()
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('terms', a.terms, 'pilot_ends_on', a.pilot_ends_on,
                            'links_until', a.pilot_ends_on + 60, 'blocked', public.agent_blocked(a.user_id))
  FROM public.agent_accounts a WHERE a.user_id = auth.uid()
$$;

-- For ask and generate: the caller is blocked, or the trip they name belongs to a blocked agent.
CREATE OR REPLACE FUNCTION public.my_ai_blocked(p_trip_id UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.agent_blocked(auth.uid()) OR (p_trip_id IS NOT NULL AND public.trip_locked(p_trip_id))
$$;

-- 3. Read-only trips ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_participate_trip(_trip_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT public.trip_role(_trip_id) IN ('owner', 'editor', 'participant') AND NOT public.trip_locked(_trip_id)
$$;
CREATE OR REPLACE FUNCTION public.can_edit_trip(_trip_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT public.trip_role(_trip_id) IN ('owner', 'editor') AND NOT public.trip_locked(_trip_id)
$$;

-- 015 read the chat through can_participate_trip; reading must survive the lock.
DROP POLICY IF EXISTS "own chat read" ON public.trip_chat_messages;
CREATE POLICY "own chat read" ON public.trip_chat_messages FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.trip_role(trip_id) IN ('owner', 'editor', 'participant'));

-- The trip row is read-only on a locked trip, but its owner must always be able to close the public
-- page: turning sharing off is the one change left, and it can't turn anything on.
CREATE OR REPLACE FUNCTION public.stop_trip_sharing(p_trip_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.trips SET is_shared = false, is_showcase = false WHERE id = p_trip_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
END;
$$;

-- A document's file sits in the uploader's own folder, so the storage policies (schema.sql, 016) alone
-- would let a blocked agent swap the file behind a document already sent. Restrictive: they only narrow.
CREATE OR REPLACE FUNCTION public.doc_on_locked_trip(_path TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.documents d WHERE d.storage_path = _path AND public.trip_locked(d.trip_id))
$$;
REVOKE EXECUTE ON FUNCTION public.doc_on_locked_trip(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.doc_on_locked_trip(text) TO authenticated;
DROP POLICY IF EXISTS "locked trip docs insert" ON storage.objects;
CREATE POLICY "locked trip docs insert" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'trip-docs' OR NOT public.doc_on_locked_trip(name));
DROP POLICY IF EXISTS "locked trip docs update" ON storage.objects;
CREATE POLICY "locked trip docs update" ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'trip-docs' OR NOT public.doc_on_locked_trip(name))
  WITH CHECK (bucket_id <> 'trip-docs' OR NOT public.doc_on_locked_trip(name));

-- auth.uid() is NULL for the service role and the SQL Editor: maintenance isn't the agent.
CREATE OR REPLACE FUNCTION public.refuse_blocked_agent()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner UUID;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'trips' THEN
    v_owner := NEW.user_id;
  ELSE
    SELECT t.user_id INTO v_owner FROM public.trips t WHERE t.id = NEW.trip_id;
  END IF;
  IF NOT public.agent_blocked(v_owner) THEN RETURN NEW; END IF;
  -- Turning a link off is always allowed (and is how a personal link is used up).
  IF TG_TABLE_NAME = 'trip_invites' AND TG_OP = 'UPDATE' THEN
    IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'agent_pilot_ended' USING ERRCODE = '42501';
END;
$$;
DROP TRIGGER IF EXISTS trips_agent_blocked ON public.trips;
CREATE TRIGGER trips_agent_blocked BEFORE INSERT ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.refuse_blocked_agent();
DROP TRIGGER IF EXISTS trip_invites_agent_blocked ON public.trip_invites;
CREATE TRIGGER trip_invites_agent_blocked BEFORE INSERT OR UPDATE ON public.trip_invites
FOR EACH ROW EXECUTE FUNCTION public.refuse_blocked_agent();
DROP TRIGGER IF EXISTS trip_clients_agent_blocked ON public.trip_clients;
CREATE TRIGGER trip_clients_agent_blocked BEFORE INSERT OR UPDATE ON public.trip_clients
FOR EACH ROW EXECUTE FUNCTION public.refuse_blocked_agent();

-- 4. The client's link after the pilot --------------------------------------------------------
-- Etc/GMT+12 is UTC-12, the last place on Earth where a day ends.
CREATE OR REPLACE FUNCTION public.client_link_open(_owner UUID, _trip_end DATE)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT public.agent_blocked(_owner) OR (
    (SELECT public.israel_today() <= a.pilot_ends_on + 60 FROM public.agent_accounts a WHERE a.user_id = _owner)
    AND (_trip_end IS NULL OR (now() AT TIME ZONE 'Etc/GMT+12')::date <= _trip_end)
  )
$$;

-- The four functions below are their latest versions (032, 024, 024, 019) plus client_link_open.
-- No comments inside get_shared_trip's body beyond 032's: the check searches its text.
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
  FROM public.trips t
  WHERE t.share_slug = p_slug AND t.is_shared = true AND length(p_slug) >= 12
    AND public.client_link_open(t.user_id, t.end_date)
$$;

CREATE OR REPLACE FUNCTION public.invite_preview(p_token TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'title', t.title, 'destination', t.destination, 'start_date', t.start_date,
    'end_date', t.end_date, 'cover_emoji', t.cover_emoji, 'role', i.role,
    'grants_lead', i.grants_lead, 'lead_email_hint', public.mask_email(i.lead_email)
  )
  FROM public.trip_invites i JOIN public.trips t ON t.id = i.trip_id
  WHERE i.token = p_token AND i.revoked_at IS NULL
    AND public.client_link_open(t.user_id, t.end_date)
$$;

CREATE OR REPLACE FUNCTION public.accept_trip_invite(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid UUID := auth.uid();
  inv public.trip_invites;
  existing public.trip_members;
  new_status TEXT;
  name TEXT;
  my_email TEXT;
  my_confirmed TIMESTAMPTZ;
  is_member BOOLEAN;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  IF public.is_anon_user() THEN RAISE EXCEPTION 'anonymous_not_allowed' USING ERRCODE = '42501'; END IF;

  -- Locked, so two people opening the same personal link can't both become the lead.
  SELECT * INTO inv FROM public.trip_invites WHERE token = p_token AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite' USING ERRCODE = 'P0002'; END IF;

  IF EXISTS (SELECT 1 FROM public.trips WHERE id = inv.trip_id AND user_id = uid) THEN
    RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', 'owner');
  END IF;

  SELECT COALESCE(NULLIF(trim(p.full_name), ''), split_part(u.email, '@', 1)), u.email, u.email_confirmed_at
    INTO name, my_email, my_confirmed
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
   WHERE u.id = uid;

  SELECT * INTO existing FROM public.trip_members WHERE trip_id = inv.trip_id AND user_id = uid;
  is_member := FOUND;

  -- After an unpaid pilot the link lives only as long as the brochure does (034). Someone
  -- already on the trip keeps their status; nobody new gets in.
  IF NOT is_member AND NOT EXISTS (
    SELECT 1 FROM public.trips t WHERE t.id = inv.trip_id AND public.client_link_open(t.user_id, t.end_date)
  ) THEN
    RAISE EXCEPTION 'invalid_invite' USING ERRCODE = 'P0002';
  END IF;

  -- Regular link: unchanged from 015. An existing member keeps their role and status.
  IF NOT inv.grants_lead THEN
    IF is_member THEN
      RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', existing.status);
    END IF;
    new_status := CASE WHEN inv.requires_approval THEN 'pending' ELSE 'active' END;
    INSERT INTO public.trip_members (trip_id, user_id, role, status, display_name, invite_id)
    VALUES (inv.trip_id, uid, inv.role, new_status, name, inv.id);
    RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', new_status);
  END IF;

  -- Personal link --------------------------------------------------------------
  -- Only agent trips have a lead; on any other trip the link is not valid.
  IF NOT public.is_agent_trip(inv.trip_id) THEN
    RAISE EXCEPTION 'invalid_invite' USING ERRCODE = 'P0002';
  END IF;
  IF inv.lead_email IS NOT NULL
     AND (my_email IS NULL OR my_confirmed IS NULL OR lower(my_email) <> lower(inv.lead_email)) THEN
    -- Not used up: the right account can still open it.
    RAISE EXCEPTION 'wrong_account' USING ERRCODE = '42501';
  END IF;
  IF is_member AND existing.status = 'removed' THEN
    RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', 'removed');
  END IF;
  IF EXISTS (SELECT 1 FROM public.trip_members m
             WHERE m.trip_id = inv.trip_id AND m.is_lead AND m.status IN ('pending', 'active')
               AND m.user_id <> uid) THEN
    RAISE EXCEPTION 'lead_taken' USING ERRCODE = '42501';
  END IF;

  -- Already on the trip without a verified email: nothing proves they are the
  -- client, and they can't be made to wait again. Left as is, link not used up;
  -- the owner can mark them lead by hand (set_trip_lead). The page tells them so.
  IF is_member AND inv.lead_email IS NULL THEN
    RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', existing.status, 'not_lead', true);
  END IF;

  -- Verified by email → in at once. Otherwise the owner approves this one person.
  new_status := CASE WHEN inv.lead_email IS NOT NULL THEN 'active' ELSE 'pending' END;
  IF is_member THEN
    -- Already on the trip (e.g. joined through the group link first), email verified:
    -- mark as lead. An existing editor stays editor; a viewer becomes a participant.
    UPDATE public.trip_members
       SET is_lead = true, status = new_status,
           -- Editor only if the owner already approved it; a pending editor becomes a participant.
           role = CASE WHEN existing.status = 'active' AND existing.role = 'editor' THEN 'editor' ELSE 'participant' END
     WHERE id = existing.id;
  ELSE
    INSERT INTO public.trip_members (trip_id, user_id, role, status, display_name, invite_id, is_lead)
    VALUES (inv.trip_id, uid, 'participant', new_status, name, inv.id, true);
  END IF;
  UPDATE public.trip_invites SET revoked_at = now() WHERE id = inv.id;
  RETURN jsonb_build_object('trip_id', inv.trip_id, 'status', new_status, 'lead', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.clone_showcase_trip(p_slug TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid UUID := auth.uid();
  src public.trips;
  new_id UUID;
  t TEXT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO src FROM public.trips
   WHERE share_slug = p_slug AND is_shared AND is_showcase AND length(p_slug) >= 12
     AND public.client_link_open(user_id, end_date);
  IF NOT FOUND THEN RAISE EXCEPTION 'not_a_showcase' USING ERRCODE = 'P0002'; END IF;

  SELECT id INTO new_id FROM public.trips WHERE user_id = uid AND demo_source_id = src.id LIMIT 1;
  IF FOUND THEN RETURN new_id; END IF;

  -- No guide contact: that is a real person's phone number.
  INSERT INTO public.trips (user_id, title, destination, start_date, end_date, trip_type, budget_level,
                            cover_emoji, image_url, demo_source_id)
  VALUES (uid, src.title, src.destination, src.start_date, src.end_date, src.trip_type, src.budget_level,
          src.cover_emoji, src.image_url, src.id)
  RETURNING id INTO new_id;

  -- Ages and preferences shape the itinerary; names become placeholders.
  INSERT INTO public.participants (trip_id, name, age, age_range, preferences)
  SELECT new_id, 'נוסע ' || row_number() OVER (ORDER BY age DESC NULLS LAST, id), age, age_range, preferences
    FROM public.participants WHERE trip_id = src.id;

  -- Row-for-row copies with a fresh id and the new trip; everything that
  -- identifies a booking or a person is blanked.
  FOREACH t IN ARRAY ARRAY['flights', 'stays', 'transfers', 'itinerary_items', 'suggestions'] LOOP
    EXECUTE format(
      'INSERT INTO public.%1$I SELECT (jsonb_populate_record(NULL::public.%1$I,
         to_jsonb(r) || jsonb_build_object(''id'', gen_random_uuid(), ''trip_id'', $1, ''created_at'', now())
         || (SELECT COALESCE(jsonb_object_agg(k, NULL), ''{}''::jsonb)
               FROM unnest(ARRAY[''booking_ref'', ''notes'', ''seats'', ''baggage'', ''phone'', ''url'']) AS k
              WHERE to_jsonb(r) ? k))).*
       FROM public.%1$I r WHERE r.trip_id = $2', t)
    USING new_id, src.id;
  END LOOP;

  INSERT INTO public.checklist_items (trip_id, title, is_done, is_shared, sort_order, created_by)
  SELECT new_id, title, false, true, sort_order, uid FROM public.checklist_items
   WHERE trip_id = src.id AND is_shared;

  RETURN new_id;
END;
$$;

-- 5. Admin -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_decide_agent(p_user_id UUID, p_approve BOOLEAN)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_status TEXT := CASE WHEN p_approve THEN 'active' ELSE 'suspended' END;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.agent_accounts
  SET status = new_status, decided_at = now(), decided_by = auth.uid(),
      -- The pilot starts at the first approval. Approving again never restarts it.
      pilot_ends_on = CASE WHEN p_approve AND terms = 'pilot' AND pilot_ends_on IS NULL
                           THEN public.israel_today() + 30 ELSE pilot_ends_on END
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'agent_request_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF p_approve THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (p_user_id, 'agent')
    ON CONFLICT (user_id, role) DO NOTHING;
  ELSE
    DELETE FROM public.user_roles WHERE user_id = p_user_id AND role = 'agent';
  END IF;
  RETURN new_status;
END;
$$;

-- Set an account's terms. A pilot needs its last day; 'paid' and 'custom' have none.
CREATE OR REPLACE FUNCTION public.admin_set_agent_plan(p_user_id UUID, p_terms TEXT, p_pilot_ends_on DATE DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_terms IS NULL OR p_terms NOT IN ('pilot', 'paid', 'custom') OR (p_terms = 'pilot' AND p_pilot_ends_on IS NULL) THEN
    RAISE EXCEPTION 'invalid_plan' USING ERRCODE = '23514';
  END IF;
  UPDATE public.agent_accounts
  SET terms = p_terms, pilot_ends_on = CASE WHEN p_terms = 'pilot' THEN p_pilot_ends_on END
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_request_not_found' USING ERRCODE = 'P0002'; END IF;
END;
$$;

-- 022's list plus the terms. The returned columns changed, so it is dropped first.
DROP FUNCTION IF EXISTS public.admin_list_agents();
CREATE FUNCTION public.admin_list_agents()
RETURNS TABLE (
  user_id UUID,
  email TEXT,
  status TEXT,
  agency_name TEXT,
  phone TEXT,
  ai_daily_usd NUMERIC,
  ai_monthly_usd NUMERIC,
  google_daily INT,
  max_active_trips INT,
  requested_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  ai_today_usd NUMERIC,
  ai_month_usd NUMERIC,
  google_searches_today INT,
  google_photos_today INT,
  active_trips INT,
  terms TEXT,
  pilot_ends_on DATE,
  blocked BOOLEAN
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.user_id, u.email::text, a.status, a.agency_name, a.phone,
         a.ai_daily_usd, a.ai_monthly_usd, a.google_daily, a.max_active_trips,
         a.requested_at, a.decided_at,
         COALESCE(SUM(GREATEST(r.cost_usd, 0)) FILTER (WHERE r.created_at >= date_trunc('day', now())), 0),
         COALESCE(SUM(GREATEST(r.cost_usd, 0)), 0),
         (count(*) FILTER (WHERE r.kind = 'google_kosher_search' AND r.created_at >= date_trunc('day', now())))::int,
         (count(*) FILTER (WHERE r.kind = 'google_place_photo' AND r.created_at >= date_trunc('day', now())))::int,
         public.agent_active_trip_count(a.user_id),
         a.terms, a.pilot_ends_on, public.agent_blocked(a.user_id)
  FROM public.agent_accounts a
  LEFT JOIN auth.users u ON u.id = a.user_id
  LEFT JOIN public.agent_runs r ON r.user_id = a.user_id AND r.created_at >= date_trunc('month', now())
  GROUP BY a.user_id, u.email
  ORDER BY (a.status = 'pending') DESC, a.requested_at DESC;
END;
$$;

-- Grants (CREATE OR REPLACE keeps the old ones) ----------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.agent_blocked(uuid), public.client_link_open(uuid, date),
  public.refuse_blocked_agent() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.israel_today(), public.trip_locked(uuid), public.my_agent_plan(),
  public.my_ai_blocked(uuid), public.stop_trip_sharing(uuid), public.admin_set_agent_plan(uuid, text, date),
  public.admin_list_agents() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trip_locked(uuid), public.my_agent_plan(), public.my_ai_blocked(uuid), public.stop_trip_sharing(uuid),
  public.admin_set_agent_plan(uuid, text, date), public.admin_list_agents() TO authenticated;

-- Check: must return zero rows ----------------------------------------------------------------------
SELECT 'blocked by running this migration' AS problem, a.agency_name AS detail
FROM public.agent_accounts a WHERE a.decided_at < now() - interval '30 days' AND a.pilot_ends_on IS NULL AND a.terms = 'pilot'
  AND a.status = 'active'
UNION ALL
SELECT 'callable by clients', p.oid::regprocedure::text
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('agent_blocked', 'client_link_open', 'refuse_blocked_agent')
  AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
UNION ALL
SELECT 'callable by anon', p.oid::regprocedure::text
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('trip_locked', 'my_agent_plan', 'my_ai_blocked', 'stop_trip_sharing', 'doc_on_locked_trip', 'admin_set_agent_plan', 'admin_list_agents', 'clone_showcase_trip')
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
UNION ALL
SELECT 'no lock in', f
FROM unnest(ARRAY['public.can_edit_trip(uuid)', 'public.can_participate_trip(uuid)']) AS f
WHERE pg_get_functiondef(f::regprocedure) NOT LIKE '%trip_locked%'
UNION ALL
SELECT 'no grace period in', f
FROM unnest(ARRAY['public.get_shared_trip(text)', 'public.invite_preview(text)', 'public.accept_trip_invite(text)',
                  'public.clone_showcase_trip(text)']) AS f
WHERE pg_get_functiondef(f::regprocedure) NOT LIKE '%client_link_open%'
UNION ALL
SELECT 'trigger missing on', t
FROM unnest(ARRAY['trips', 'trip_invites', 'trip_clients']) AS t
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = ('public.' || t)::regclass
                  AND tgname = t || '_agent_blocked' AND NOT tgisinternal)
UNION ALL
SELECT 'authenticated can write agent_accounts', privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'authenticated' AND table_schema = 'public' AND table_name = 'agent_accounts' AND privilege_type <> 'SELECT'
UNION ALL
SELECT 'get_shared_trip exposes', leak
FROM unnest(ARRAY['client_name', 'client_phone', 'client_email', 'booking_ref', 'seats', 'baggage', 'is_sample', '''notes''',
                  '''participants''', '''documents''', 'x.phone', 'x.url', 'x.notes', 'pickup_location', 'dropoff_location',
                  'x.pickup_at', 'x.return_at', 'pilot_ends_on']) AS leak
WHERE pg_get_functiondef('public.get_shared_trip(text)'::regprocedure) LIKE '%' || leak || '%'
UNION ALL
SELECT 'grant to anon', table_name || ' ' || privilege_type
FROM information_schema.role_table_grants WHERE grantee = 'anon' AND table_schema = 'public';
