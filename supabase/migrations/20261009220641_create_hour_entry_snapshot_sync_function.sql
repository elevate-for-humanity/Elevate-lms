-- 20261009220641_create_hour_entry_snapshot_sync_function: record of the migration applied to production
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

create or replace function public.sync_apprentice_ojl_from_hour_entries()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_application_id uuid;
  v_total numeric;
begin
  if tg_op = 'DELETE' then
    v_user_id := old.user_id;
    v_application_id := old.apprentice_application_id;
  else
    v_user_id := new.user_id;
    v_application_id := new.apprentice_application_id;
  end if;

  select coalesce(sum(he.hours) filter (where he.status = 'approved'), 0)
    into v_total
  from public.hour_entries he
  where he.user_id = v_user_id
     or (v_application_id is not null and he.apprentice_application_id = v_application_id);

  update public.apprentices a
  set hours_completed = v_total,
      ojl_hours = v_total,
      updated_at = now()
  where a.user_id = v_user_id
     or (v_application_id is not null and a.application_id = v_application_id);

  if tg_op = 'UPDATE'
     and (old.user_id is distinct from new.user_id
          or old.apprentice_application_id is distinct from new.apprentice_application_id) then
    select coalesce(sum(he.hours) filter (where he.status = 'approved'), 0)
      into v_total
    from public.hour_entries he
    where he.user_id = old.user_id
       or (old.apprentice_application_id is not null
           and he.apprentice_application_id = old.apprentice_application_id);

    update public.apprentices a
    set hours_completed = v_total,
        ojl_hours = v_total,
        updated_at = now()
    where a.user_id = old.user_id
       or (old.apprentice_application_id is not null
           and a.application_id = old.apprentice_application_id);
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

revoke all on function public.sync_apprentice_ojl_from_hour_entries() from public;
revoke all on function public.sync_apprentice_ojl_from_hour_entries() from anon;
revoke all on function public.sync_apprentice_ojl_from_hour_entries() from authenticated;
