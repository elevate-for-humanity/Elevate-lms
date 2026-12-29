-- 20260822142454_active_certificate_scope_uniqueness: record of the migration applied to production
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

alter table public.certificates add column if not exists revoked_at timestamptz, add column if not exists revoked_reason text; drop index if exists public.uq_certificates_student_course; create unique index uq_certificates_student_course on public.certificates(student_id, course_id) where student_id is not null and course_id is not null and revoked_at is null; drop index if exists public.uq_certificates_student_program; create unique index uq_certificates_student_program on public.certificates(student_id, program_id) where student_id is not null and program_id is not null and course_id is null and revoked_at is null;
