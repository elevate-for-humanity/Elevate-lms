-- 20260806220951_backfill_application_ownership: record of the migration applied to production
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

-- Repair historical application ownership without creating Auth users or
-- changing admissions/enrollment decisions.

-- Link previously unowned applications only when their normalized email
-- exactly matches an existing Auth identity.
UPDATE public.applications a
SET user_id = u.id,
    updated_at = COALESCE(a.updated_at, now())
FROM auth.users u
WHERE a.user_id IS NULL
  AND a.normalized_email IS NOT NULL
  AND lower(u.email) = a.normalized_email;

-- Restore missing profile rows for Auth users already linked to applications.
-- Latest application data supplies contact/program fields; every restored
-- applicant remains pending until the approval service activates enrollment.
WITH latest_application AS (
  SELECT DISTINCT ON (a.user_id)
    a.user_id,
    a.email,
    a.first_name,
    a.last_name,
    a.phone,
    a.city,
    COALESCE(NULLIF(a.zip, ''), NULLIF(a.zip_code, '')) AS zip,
    COALESCE(NULLIF(a.program_slug, ''), NULLIF(a.pathway_slug, ''), NULLIF(a.program_interest, '')) AS program,
    a.funding_type
  FROM public.applications a
  JOIN auth.users u ON u.id = a.user_id
  WHERE a.user_id IS NOT NULL
  ORDER BY a.user_id, a.created_at DESC NULLS LAST, a.id DESC
)
INSERT INTO public.profiles (
  id,
  email,
  full_name,
  first_name,
  last_name,
  phone,
  city,
  zip,
  zip_code,
  role,
  roles,
  enrollment_status,
  status,
  is_active,
  onboarding_completed,
  program,
  funding_source
)
SELECT
  la.user_id,
  lower(la.email),
  trim(concat_ws(' ', la.first_name, la.last_name)),
  la.first_name,
  la.last_name,
  la.phone,
  la.city,
  la.zip,
  la.zip,
  'student',
  '["student"]'::jsonb,
  'pending',
  'pending',
  true,
  false,
  la.program,
  la.funding_type
FROM latest_application la
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.id = la.user_id
);

COMMENT ON TABLE public.applications IS
  'Canonical applicant intake and admissions record. Legacy compatibility columns remain until every consumer is migrated; new code must use normalized_email, normalized_phone, program_slug, funding_type, status, user_id, and reference_number.';

COMMENT ON TABLE public.program_enrollments IS
  'Canonical approved/funded learner enrollment and LMS-access contract.';
