-- Ensure the legacy enrollments / certificates tables exist.
--
-- tests/e2e/enrollment-lifecycle.spec.ts drives the full lifecycle
-- (signup -> profile -> enroll -> progress -> complete -> certificate)
-- against these tables, and the schema-governance baseline
-- (20260227000003) defines both. The isolated QA project was missing
-- both tables entirely (PGRST205 "Could not find the table
-- 'public.enrollments' in the schema cache", run 50134192402 shard 4/4,
-- 2026-12-17), the same QA drift class as the missing handle_new_user
-- trigger fixed in 20261217130000. CREATE TABLE IF NOT EXISTS is a
-- no-op wherever the baseline already landed; enrollments.id gains the
-- gen_random_uuid() default the lifecycle insert relies on when it
-- reads the inserted row back by id.

CREATE TABLE IF NOT EXISTS public.enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  course_id UUID,
  status TEXT,
  progress INTEGER,
  enrolled_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  tenant_id UUID,
  program_id UUID
);

CREATE TABLE IF NOT EXISTS public.certificates (
  id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID,
  course_id UUID NOT NULL,
  enrollment_id UUID NOT NULL,
  certificate_number TEXT,
  issued_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  pdf_url TEXT,
  verification_url TEXT,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  tenant_id UUID,
  student_id UUID,
  verification_code TEXT,
  course_title TEXT,
  program_name TEXT,
  hours_completed NUMERIC,
  issued_date TEXT,
  certificate_url TEXT,
  course_name TEXT,
  program_id UUID,
  signed_by TEXT,
  status TEXT,
  student_email TEXT,
  student_name TEXT,
  title TEXT,
  completion_date DATE,
  issued_by TEXT,
  serial TEXT,
  template_id UUID,
  credential_stack JSONB
);

-- The E2E preflight (Verify isolated QA database and three-service E2E
-- configuration) rejects any public table with row-level security
-- disabled: QA_PUBLIC_TABLE_RLS_DISABLED (run 50174146035, all four
-- desktop-chrome shards + apprenticeship authenticated aborted before
-- any test ran, 2026-12-17). CREATE TABLE above leaves RLS off, so
-- enable it explicitly; ALTER is idempotent and also corrects a table
-- an earlier run of this migration already created without RLS.
--
-- enrollments is guarded by relkind: in production public.enrollments
-- is a VIEW (relkind 'v'), CREATE TABLE IF NOT EXISTS above no-ops, and
-- a bare ALTER TABLE ... ENABLE ROW LEVEL SECURITY is refused by
-- Postgres ("enrollments is not a table"). Only enable RLS when the
-- relation is a real table (relkind 'r'), e.g. the QA project where
-- this migration actually creates it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'enrollments'
      AND c.relkind = 'r'
  ) THEN
    ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
