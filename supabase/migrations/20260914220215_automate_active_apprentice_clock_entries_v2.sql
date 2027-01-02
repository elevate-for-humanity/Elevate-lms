-- 20260914220215_automate_active_apprentice_clock_entries_v2: record of the migration applied to production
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


create or replace function public.ensure_active_apprentice_clock_entries(p_reference_date date default current_date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week_start date := date_trunc('week', p_reference_date)::date;
  v_week_end date := (date_trunc('week', p_reference_date)::date + 6);
  v_affected integer := 0;
  v_updated integer := 0;
  v_inserted integer := 0;
begin
  with eligible as (
    select
      a.user_id as apprentice_id,
      coalesce(s.partner_id, a.shop_id) as partner_id,
      coalesce(upper(p.slug), upper(a.program_id::text)) as program_key,
      s.id as site_id
    from public.apprentices a
    join public.profiles pr
      on pr.id = a.user_id
     and pr.is_active = true
     and coalesce(pr.suspended, false) = false
    left join public.programs p on p.id = a.program_id
    left join lateral (
      select x.id, x.partner_id
      from public.apprentice_sites x
      where x.shop_id = a.shop_id and x.is_active = true
      order by x.updated_at desc nulls last, x.created_at desc
      limit 1
    ) s on true
    where a.status = 'active'
      and a.user_id is not null
      and a.shop_id is not null
      and a.program_id is not null
  )
  update public.progress_entries pe
  set
    site_id = coalesce(pe.site_id, e.site_id),
    max_hours_per_week = coalesce(pe.max_hours_per_week, 40),
    updated_at = now()
  from eligible e
  where pe.apprentice_id = e.apprentice_id
    and pe.work_date = v_week_start;
  get diagnostics v_updated = row_count;

  with eligible as (
    select
      a.user_id as apprentice_id,
      coalesce(s.partner_id, a.shop_id) as partner_id,
      coalesce(upper(p.slug), upper(a.program_id::text)) as program_key,
      s.id as site_id
    from public.apprentices a
    join public.profiles pr
      on pr.id = a.user_id
     and pr.is_active = true
     and coalesce(pr.suspended, false) = false
    left join public.programs p on p.id = a.program_id
    left join lateral (
      select x.id, x.partner_id
      from public.apprentice_sites x
      where x.shop_id = a.shop_id and x.is_active = true
      order by x.updated_at desc nulls last, x.created_at desc
      limit 1
    ) s on true
    where a.status = 'active'
      and a.user_id is not null
      and a.shop_id is not null
      and a.program_id is not null
      and not exists (
        select 1 from public.progress_entries pe
        where pe.apprentice_id = a.user_id
          and pe.work_date = v_week_start
      )
  )
  insert into public.progress_entries
    (apprentice_id, partner_id, program_id, site_id, work_date, week_ending,
     hours_worked, submitted_by, status, max_hours_per_week)
  select
    apprentice_id, partner_id, program_key, site_id, v_week_start, v_week_end,
    0, apprentice_id, 'draft', 40
  from eligible;
  get diagnostics v_inserted = row_count;

  v_affected := v_updated + v_inserted;
  return v_affected;
end;
$$;

revoke all on function public.ensure_active_apprentice_clock_entries(date) from public;
grant execute on function public.ensure_active_apprentice_clock_entries(date) to service_role;

create or replace function public.initialize_apprentice_clock_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'active' and new.user_id is not null then
    perform public.ensure_active_apprentice_clock_entries(current_date);
  end if;
  return new;
end;
$$;

drop trigger if exists initialize_apprentice_clock_entry_trigger on public.apprentices;
create trigger initialize_apprentice_clock_entry_trigger
after insert or update of status, shop_id, program_id, user_id
on public.apprentices
for each row
execute function public.initialize_apprentice_clock_entry();

do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='initialize-active-apprentice-clock-entries';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;
  perform cron.schedule(
    'initialize-active-apprentice-clock-entries',
    '5 0 * * 1',
    'select public.ensure_active_apprentice_clock_entries(current_date);'
  );
end $$;

select public.ensure_active_apprentice_clock_entries(current_date);
