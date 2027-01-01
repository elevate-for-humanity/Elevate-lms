-- 20261117120243_preserve_paris_archived_repair_evidence_20261117: record of the migration applied to production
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

create table if not exists maintenance.paris_recovery_evidence_20261117 as select id as archive_id, original_id, record_id, action, old_data, new_data, archived_at from public.audit_archive where table_name='paris_code_repairs' with no data; insert into maintenance.paris_recovery_evidence_20261117 (archive_id,original_id,record_id,action,old_data,new_data,archived_at) select a.id,a.original_id,a.record_id,a.action,a.old_data,a.new_data,a.archived_at from public.audit_archive a where a.table_name='paris_code_repairs' and not exists (select 1 from maintenance.paris_recovery_evidence_20261117 r where r.archive_id=a.id); create unique index if not exists paris_recovery_evidence_archive_id_20261117 on maintenance.paris_recovery_evidence_20261117(archive_id);
