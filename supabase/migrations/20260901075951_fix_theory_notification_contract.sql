-- 20260901075951_fix_theory_notification_contract: record of the migration applied to production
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

-- Align the theory scheduler with the canonical notifications.type constraint.
do $migration$
declare
  v_definition text;
begin
  select pg_get_functiondef('public.queue_due_theory_schedule_notifications(timestamptz)'::regprocedure)
  into v_definition;
  execute replace(v_definition, '''theory_'' || v_event,', '''reminder'',');
end
$migration$;

create index if not exists apprenticeship_theory_schedules_course_idx
  on public.apprenticeship_theory_schedules(course_id);
create index if not exists apprenticeship_theory_schedules_created_by_idx
  on public.apprenticeship_theory_schedules(created_by);
