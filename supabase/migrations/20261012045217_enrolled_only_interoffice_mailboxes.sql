-- 20261012045217_enrolled_only_interoffice_mailboxes: record of the migration applied to production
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

create or replace function public.communication_email_provision_learner(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare learner public.profiles%rowtype;
begin
select p.* into learner from public.profiles p join auth.users u on u.id=p.id
where p.id=p_user_id and p.role in ('student','learner','apprentice','barber_apprentice','cosmetology_apprentice')
and coalesce(p.is_active,true) and lower(coalesce(p.status,'active')) not in ('inactive','archived','suspended','deleted')
and not public.communication_email_is_test_identity(p.email,p.full_name)
and (exists(select 1 from public.apprentices a where a.user_id=p.id and a.status='active')
or exists(select 1 from public.program_enrollments e where coalesce(e.user_id,e.student_id)=p.id and e.status in ('active','enrolled','in_progress')));
if not found then return; end if;
perform public.communication_email_ensure_mailbox(p_kind=>'individual',
p_display_name=>coalesce(nullif(trim(learner.full_name),''),split_part(learner.email,'@',1)),
p_owner_user_id=>learner.id,p_member_user_id=>learner.id,p_tenant_id=>learner.tenant_id,p_access_level=>'owner');
end; $$;
revoke execute on function public.communication_email_provision_learner(uuid) from public,anon,authenticated;
grant execute on function public.communication_email_provision_learner(uuid) to service_role;

-- Reverse only the personal-mailbox activation added earlier in this session.
-- No profile, role, enrollment, message, membership, or credential is removed.
update public.communication_email_mailboxes m set active=false,updated_at=now()
from public.profiles p
where m.owner_user_id=p.id and m.mailbox_kind='individual'
and p.role in ('student','learner','apprentice','barber_apprentice','cosmetology_apprentice')
and not exists(select 1 from public.apprentices a where a.user_id=p.id and a.status='active')
and not exists(select 1 from public.program_enrollments e where coalesce(e.user_id,e.student_id)=p.id and e.status in ('active','enrolled','in_progress'))
and not exists(select 1 from public.user_roles ur left join public.roles r on r.id::text=ur.role_id::text
where ur.user_id=p.id and coalesce(r.name,ur.role) in ('admin','super_admin','staff','instructor','program_holder','host_shop'));
