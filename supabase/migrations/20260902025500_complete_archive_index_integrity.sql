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

-- Replay guard (2027-01-02): all three identity additions below already
-- exist on the production-shaped database (verified in pg_constraint /
-- pg_attribute: pg_net_http_response_archive_pkey, and archive_id plus
-- a primary key on both maintenance archive tables; the applied twin
-- 20260902024850 performed them), so the unguarded statements fail
-- with 42P16/42701. Each now runs inside an existence guard; where
-- absent (a fresh replay at this file's position), the original
-- statements execute unchanged.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'audit_private.pg_net_http_response_archive'::regclass
      and conname = 'pg_net_http_response_archive_pkey'
  ) then
    alter table audit_private.pg_net_http_response_archive
      add constraint pg_net_http_response_archive_pkey primary key (id);
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'maintenance' and table_name = 'migration_history_dedup_archive' and column_name = 'archive_id'
  ) then
    alter table maintenance.migration_history_dedup_archive
      add column archive_id bigint generated always as identity primary key;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'maintenance' and table_name = 'storage_bucket_cleanup_archive' and column_name = 'archive_id'
  ) then
    alter table maintenance.storage_bucket_cleanup_archive
      add column archive_id bigint generated always as identity primary key;
  end if;
end $$;
