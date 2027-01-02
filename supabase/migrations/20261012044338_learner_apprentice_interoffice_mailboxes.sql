-- 20261012044338_learner_apprentice_interoffice_mailboxes: record of the migration applied to production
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

-- Add only personal learner/apprentice mailboxes. No shared mailbox memberships,
-- staff roles, existing addresses, or organization provisioning rules are changed.
create or replace function public.communication_email_provision_learner(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare learner public.profiles%rowtype;
begin
  select p.* into learner from public.profiles p join auth.users u on u.id=p.id
  where p.id=p_user_id
    and p.role in ('student','learner','apprentice','barber_apprentice','cosmetology_apprentice')
    and coalesce(p.is_active,true)
    and lower(coalesce(p.status,'active')) not in ('inactive','archived','suspended','deleted')
    and not public.communication_email_is_test_identity(p.email,p.full_name);
  if not found then return; end if;
  perform public.communication_email_ensure_mailbox(
    p_kind=>'individual',
    p_display_name=>coalesce(nullif(trim(learner.full_name),''),nullif(trim(concat_ws(' ',learner.first_name,learner.last_name)),''),split_part(learner.email,'@',1)),
    p_owner_user_id=>learner.id,p_member_user_id=>learner.id,
    p_tenant_id=>learner.tenant_id,p_access_level=>'owner'
  );
end; $$;
revoke execute on function public.communication_email_provision_learner(uuid) from public,anon,authenticated;
grant execute on function public.communication_email_provision_learner(uuid) to service_role;

create or replace function public.communication_email_sync_learner_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.communication_email_provision_learner(new.id);
  return new;
end; $$;
revoke execute on function public.communication_email_sync_learner_trigger() from public,anon,authenticated;
-- Trigger runs after the established profile provisioning trigger alphabetically.
create trigger z_communication_email_learner_sync
  after insert or update of role,is_active,status,full_name,first_name,last_name,email
  on public.profiles for each row execute function public.communication_email_sync_learner_trigger();

do $$ declare learner_id uuid; begin
  for learner_id in select p.id from public.profiles p join auth.users u on u.id=p.id
    where p.role in ('student','learner','apprentice','barber_apprentice','cosmetology_apprentice')
      and coalesce(p.is_active,true) and lower(coalesce(p.status,'active')) not in ('inactive','archived','suspended','deleted')
      and not public.communication_email_is_test_identity(p.email,p.full_name)
  loop perform public.communication_email_provision_learner(learner_id); end loop;
end; $$;
