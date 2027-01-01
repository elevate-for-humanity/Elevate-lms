-- 20260810043722_consolidate_job_opportunities_into_postings: record of the migration applied to production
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

INSERT INTO public.job_postings (
  id,
  employer_id,
  title,
  description,
  salary_range,
  location,
  job_type,
  employment_type,
  status,
  external_source,
  external_id,
  created_at,
  updated_at
)
SELECT
  jo.id,
  jo.employer_id,
  jo.title,
  jo.description,
  jo.salary_range,
  jo.location,
  jo.job_type,
  jo.job_type,
  CASE WHEN jo.status IN ('open', 'active') THEN 'active' ELSE 'closed' END,
  'legacy_job_opportunities',
  jo.id::text,
  jo.created_at,
  jo.updated_at
FROM public.job_opportunities jo
ON CONFLICT (id) DO NOTHING;

DROP TABLE public.job_opportunities;
