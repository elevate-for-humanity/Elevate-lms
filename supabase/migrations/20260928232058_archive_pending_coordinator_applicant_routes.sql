-- 20260928232058_archive_pending_coordinator_applicant_routes: record of the migration applied to production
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

-- Archive only applicant projections from the pending coordinator. Canonical
-- applications and enrollment records remain untouched and this is reversible.
update public.program_holder_students
set status = 'routing_replaced',
    updated_at = now()
where program_holder_id = (select id from public.program_holders where organization_name = 'Top Ace Solutions' order by created_at asc limit 1)
  and application_id is not null;
