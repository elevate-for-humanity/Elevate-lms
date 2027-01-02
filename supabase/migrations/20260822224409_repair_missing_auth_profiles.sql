-- 20260822224409_repair_missing_auth_profiles: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tenants
    WHERE is_platform_owner = true AND COALESCE(status, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'Cannot repair missing profiles: no active platform-owner tenant';
  END IF;
END
$$;

WITH platform_owner AS (
  SELECT id FROM public.tenants
  WHERE is_platform_owner = true AND COALESCE(status, 'active') = 'active'
  ORDER BY created_at ASC LIMIT 1
), missing_users AS (
  SELECT au.* FROM auth.users au
  LEFT JOIN public.profiles p ON p.id = au.id
  WHERE p.id IS NULL
), resolved AS (
  SELECT au.id, au.email, au.raw_user_meta_data, au.last_sign_in_at,
         COALESCE(metadata_tenant.id, owner.id) AS tenant_id
  FROM missing_users au
  CROSS JOIN platform_owner owner
  LEFT JOIN LATERAL (
    SELECT t.id FROM public.tenants t
    WHERE (au.raw_user_meta_data ->> 'tenant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND t.id = (au.raw_user_meta_data ->> 'tenant_id')::uuid
      AND COALESCE(t.status, 'active') = 'active'
    LIMIT 1
  ) metadata_tenant ON true
)
INSERT INTO public.profiles (id,email,role,tenant_id,full_name,last_sign_in_at)
SELECT r.id, r.email,
  CASE
    WHEN lower(COALESCE(r.raw_user_meta_data ->> 'role', 'student')) = ANY (
      ARRAY['student','staff','partner','employer','program_holder','instructor','admin','super_admin','apprentice','mentor','case_manager','creator','sponsor','host_shop','guest']::text[]
    ) THEN lower(COALESCE(r.raw_user_meta_data ->> 'role', 'student'))
    ELSE 'student'
  END,
  r.tenant_id,
  COALESCE(NULLIF(r.raw_user_meta_data ->> 'full_name',''), NULLIF(trim(COALESCE(r.raw_user_meta_data ->> 'first_name','') || ' ' || COALESCE(r.raw_user_meta_data ->> 'last_name','')), '')),
  r.last_sign_in_at
FROM resolved r
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM auth.users au
    LEFT JOIN public.profiles p ON p.id = au.id
    WHERE p.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Profile recovery incomplete: auth users without profiles remain';
  END IF;
END
$$;
