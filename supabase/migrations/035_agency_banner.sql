-- ============================================================================
-- 035 — A large agency banner with a slogan on the public trip page
--
-- 1. profiles.agency_banner (off by default) and profiles.agency_slogan. The
--    agent sets both in Settings → מיתוג סוכנות. Existing pages don't change
--    until an agent turns the banner on.
-- 2. The slogan is free text that strangers read under an agency's logo, and
--    nobody approves it, so the table itself limits it: one line, up to 60
--    characters, and no link, email, phone number or invisible/direction
--    characters. isAgencySlogan() in src/lib/agency-brand.ts is the same check.
-- 3. agency_branding (023) also returns `banner` and `slogan`, still only for an
--    ACTIVE agent. The slogan leaves the database only while the banner is on.
--    get_shared_trip (034) calls agency_branding, so it isn't redefined here.
--
-- Idempotent. Paste into the SQL Editor after 034, BEFORE the site is deployed
-- (Settings saves the two new columns).
-- ============================================================================

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS agency_banner BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS agency_slogan TEXT;

-- NFKC first, so full-width lookalikes (．＠ or ０) count as the real characters.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_agency_slogan_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_agency_slogan_check CHECK (
  agency_slogan IS NULL OR (
    agency_slogan = btrim(agency_slogan)
    AND char_length(agency_slogan) BETWEEN 1 AND 60
    AND agency_slogan !~ U&'[\0001-\001F\007F-\009F\00AD\061C\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    -- characters that look like nothing (U+FE0F is left alone: ordinary emoji use it)
    AND agency_slogan !~ U&'[\034F\115F\1160\180B-\180F\2800\3164\FFA0\FFF9-\FFFB\+0E0000-\+0E0FFF]'
    AND normalize(agency_slogan, NFKC) !~* U&'@|://|www[.]|[0-9a-z\0590-\05FF][.][a-z\0590-\05FF]{2}'
    -- the same for any alphabet: a dot glued between two words
    AND normalize(agency_slogan, NFKC) !~ U&'[^[:space:].][.\3002][^[:space:].0-9]{2}'
    AND length(regexp_replace(normalize(agency_slogan, NFKC), U&'[^0-9\0660-\0669\06F0-\06F9]', '', 'g')) < 7
  )
);

CREATE OR REPLACE FUNCTION public.agency_branding(_owner UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'name', nullif(btrim(a.agency_name), ''),
    'color', CASE WHEN p.agency_color ~ '^#[0-9A-Fa-f]{6}$' THEN p.agency_color END,
    'banner', p.agency_banner,
    'slogan', CASE WHEN p.agency_banner THEN p.agency_slogan END,
    'logo_path', (
      SELECT l.path
      FROM (SELECT substring(p.agency_logo_url FROM '/storage/v1/object/public/agency-logos/(.+)$') AS path) l
      WHERE l.path ~ ('^' || _owner::text || '/[A-Za-z0-9_-]+\.(png|jpe?g|webp)$')
        AND EXISTS (
          SELECT 1 FROM storage.objects o
          WHERE o.bucket_id = 'agency-logos'
            AND o.name = l.path
            AND o.metadata->>'mimetype' IN ('image/png', 'image/jpeg', 'image/webp')
            AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,18}$'
                     THEN (o.metadata->>'size')::bigint <= 1048576 ELSE false END
        )
    )
  )
  FROM public.profiles p
  JOIN public.agent_accounts a ON a.user_id = p.id AND a.status = 'active'
  WHERE p.id = _owner
    AND public.has_role(_owner, 'agent')
$$;
REVOKE EXECUTE ON FUNCTION public.agency_branding(uuid) FROM PUBLIC, anon, authenticated;

-- Check: must return zero rows -----------------------------------------------------
SELECT 'missing column' AS kind, c AS name
FROM unnest(ARRAY['agency_banner', 'agency_slogan']) AS c
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = c)
UNION ALL
SELECT 'missing slogan check', 'profiles'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_agency_slogan_check' AND convalidated)
UNION ALL
SELECT 'agency_branding without', part
FROM unnest(ARRAY['status = ''active''', 'has_role(_owner, ''agent'')', 'a.agency_name', '''logo_path''', 'mimetype', '1048576',
                  'WHEN p.agency_banner THEN p.agency_slogan']) AS part
WHERE position(part IN pg_get_functiondef('public.agency_branding(uuid)'::regprocedure)) = 0
UNION ALL
SELECT 'agency_branding callable by', r
FROM unnest(ARRAY['anon', 'authenticated']) AS r
WHERE has_function_privilege(r, 'public.agency_branding(uuid)', 'EXECUTE')
UNION ALL
SELECT 'grant to anon', table_name || ' ' || privilege_type
FROM information_schema.role_table_grants WHERE grantee = 'anon' AND table_schema = 'public';
