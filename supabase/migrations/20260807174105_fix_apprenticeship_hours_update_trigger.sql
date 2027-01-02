-- 20260807174105_fix_apprenticeship_hours_update_trigger: record of the migration applied to production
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

create or replace function public.update_apprenticeship_hours()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_status varchar(20);
begin
  if new.rejection_reason is not null and new.rejection_reason <> '' then
    v_status := 'disputed';
  elsif new.approved = true then
    v_status := 'verified';
  elsif old.approved = true and new.approved = false then
    v_status := 'submitted';
  else
    v_status := coalesce(new.status, old.status, 'submitted');
  end if;

  update public.progress_entries set
    partner_id = coalesce(new.shop_id, new.partner_id, old.shop_id, old.partner_id),
    hours_worked = coalesce(new.hours, new.hours_worked, old.hours, old.hours_worked),
    tasks_completed = coalesce(new.category, new.description, old.category, old.description, ''),
    notes = case when v_status = 'disputed'
      then coalesce(new.rejection_reason, new.notes, old.notes)
      else coalesce(new.notes, old.notes)
    end,
    status = v_status,
    verified_by = case when v_status = 'verified'
      then coalesce(new.approved_by, auth.uid(), old.approved_by)
      else null
    end,
    verified_at = case when v_status = 'verified'
      then coalesce(new.approved_at, now(), old.approved_at)
      else null
    end,
    updated_at = now()
  where id = old.id;

  return new;
end;
$function$;
