-- 20260902024850_complete_archive_index_integrity: record of the migration applied to production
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

-- Complete integrity coverage outside the exposed public schema. Archived FSSA
-- relationships still need indexes for maintenance operations, and archive
-- tables need stable row identities for deterministic retention and deletion.

create index if not exists idx_fssa_attendance_recorded_by
  on fssa_archive.fssa_attendance(recorded_by);
create index if not exists idx_fssa_budget_entered_by
  on fssa_archive.fssa_budget(entered_by);
create index if not exists idx_fssa_participants_exit_interview_by
  on fssa_archive.fssa_participants(exit_interview_by);
create index if not exists idx_fssa_participants_exit_recorded_by
  on fssa_archive.fssa_participants(exit_recorded_by);
create index if not exists idx_fssa_participants_intake_staff_id
  on fssa_archive.fssa_participants(intake_staff_id);

alter table audit_private.pg_net_http_response_archive
  add constraint pg_net_http_response_archive_pkey primary key (id);

alter table maintenance.migration_history_dedup_archive
  add column archive_id bigint generated always as identity primary key;

alter table maintenance.storage_bucket_cleanup_archive
  add column archive_id bigint generated always as identity primary key;
