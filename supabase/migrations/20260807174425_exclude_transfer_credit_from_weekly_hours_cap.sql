-- 20260807174425_exclude_transfer_credit_from_weekly_hours_cap: record of the migration applied to production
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

create or replace function public.enforce_weekly_hours_cap()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_total numeric;
  v_cap numeric;
begin
  if upper(coalesce(NEW.tasks_completed,'')) in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS') then
    return NEW;
  end if;

  v_cap := coalesce(NEW.max_hours_per_week, 40);

  select coalesce(sum(hours_worked), 0)
    into v_total
    from public.progress_entries
   where apprentice_id = NEW.apprentice_id
     and partner_id = NEW.partner_id
     and program_id = NEW.program_id
     and week_ending = NEW.week_ending
     and upper(coalesce(tasks_completed,'')) not in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS')
     and id <> coalesce(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid);

  v_total := v_total + coalesce(NEW.hours_worked, 0);

  if v_total > v_cap then
    raise exception 'Weekly hours cap exceeded: total=% cap=%', v_total, v_cap using errcode = '23514';
  end if;

  return NEW;
end;
$function$;
