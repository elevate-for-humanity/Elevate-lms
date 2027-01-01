-- 20260829142019_restrict_staff_processes_read_to_staff: record of the migration applied to production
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

drop policy if exists auth_read_staff_processes on public.staff_processes;
drop policy if exists process_policy on public.staff_processes;
drop policy if exists staff_processes_staff_select on public.staff_processes;
create policy staff_processes_staff_select
on public.staff_processes
for select
to authenticated
using ((select rpc_private.is_staff()));
grant select on table public.staff_processes to authenticated;
