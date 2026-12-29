-- 20260811212904_fix_host_shop_partnership_audit: record of the migration applied to production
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

create or replace function public.log_host_shop_partnership_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_record_id text;
begin
  v_record_id := coalesce(new.id, old.id)::text;
  insert into public.audit_logs (action,actor_id,target_type,target_id,entity,entity_type,entity_id,before_state,after_state,metadata)
  values (
    lower(tg_op),
    auth.uid(),
    'host_shop_partnership',
    v_record_id,
    'host_shop_partnerships',
    'host_shop_partnership',
    v_record_id,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
    jsonb_build_object('table','host_shop_partnerships','trigger_op',tg_op)
  );
  return coalesce(new, old);
end;
$$;
