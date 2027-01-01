-- 20260807174513_exclude_transfer_credit_from_progress_shift_rules: record of the migration applied to production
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

create or replace function public.enforce_weekly_cap_and_derive_hours()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_work_date date;
  v_week_ending date;
  v_paid_hours numeric;
  v_week_sum numeric;
  v_cap numeric;
begin
  v_work_date := coalesce(NEW.work_date, current_date);
  NEW.work_date := v_work_date;
  v_week_ending := coalesce(NEW.week_ending, public.compute_week_ending(v_work_date));
  NEW.week_ending := v_week_ending;

  if NEW.clock_in_at is not null and NEW.clock_out_at is not null then
    v_paid_hours := public.compute_paid_hours(NEW.clock_in_at, NEW.clock_out_at, NEW.lunch_start_at, NEW.lunch_end_at);
    NEW.hours_worked := coalesce(v_paid_hours, NEW.hours_worked);
  end if;

  if upper(coalesce(NEW.tasks_completed,'')) in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS') then
    return NEW;
  end if;

  v_cap := coalesce(NEW.max_hours_per_week, 40);
  if NEW.hours_worked is not null then
    select coalesce(sum(hours_worked), 0)
      into v_week_sum
      from public.progress_entries
     where apprentice_id = NEW.apprentice_id
       and partner_id = NEW.partner_id
       and program_id = NEW.program_id
       and week_ending = NEW.week_ending
       and upper(coalesce(tasks_completed,'')) not in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS')
       and id <> coalesce(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid);

    if (v_week_sum + coalesce(NEW.hours_worked,0)) > v_cap then
      raise exception 'Weekly hour cap exceeded. week_total=% cap=%', (v_week_sum + NEW.hours_worked), v_cap using errcode='23514';
    end if;
  end if;
  return NEW;
end;
$function$;

create or replace function public.prevent_duplicate_daily_shift()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if upper(coalesce(NEW.tasks_completed,'')) in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS') then
    return NEW;
  end if;

  if exists (
    select 1 from public.progress_entries pe
     where pe.apprentice_id = NEW.apprentice_id
       and pe.partner_id = NEW.partner_id
       and pe.program_id = NEW.program_id
       and pe.work_date = NEW.work_date
       and upper(coalesce(pe.tasks_completed,'')) not in ('TRANSFER CREDIT','PRIOR TRAINING CREDIT','TRANSFER HOURS','PRIOR HOURS')
  ) then
    raise exception 'Shift already exists for this day' using errcode='23505';
  end if;
  return NEW;
end;
$function$;
