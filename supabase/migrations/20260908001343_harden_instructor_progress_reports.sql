-- 20260908001343_harden_instructor_progress_reports: record of the migration applied to production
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

create index if not exists instructor_progress_reports_program_idx
  on public.instructor_progress_reports(program_id);

drop policy if exists instructor_progress_reports_read_own
  on public.instructor_progress_reports;
create policy instructor_progress_reports_read_own
  on public.instructor_progress_reports for select to authenticated
  using (
    instructor_id = (select auth.uid())
    or student_id = (select auth.uid())
  );

alter function public.prevent_instructor_progress_report_mutation()
  set search_path = '';
