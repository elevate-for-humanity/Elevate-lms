-- 20261012052707_enrolled_mailbox_lifecycle: record of the migration applied to production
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

create or replace function public.communication_email_sync_training_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
declare current_id uuid; previous_id uuid; row_data jsonb; eligible boolean;
begin
row_data=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
current_id=coalesce(nullif(row_data->>'user_id',''),nullif(row_data->>'student_id',''))::uuid;
if current_id is not null then
eligible=exists(select 1 from public.apprentices a where a.user_id=current_id and a.status='active')
or exists(select 1 from public.program_enrollments e where coalesce(e.user_id,e.student_id)=current_id and e.status in ('active','enrolled','in_progress'));
if eligible then perform public.communication_email_provision_learner(current_id);
else
update public.communication_email_mailboxes m set active=false,updated_at=now()
where m.owner_user_id=current_id and m.mailbox_kind='individual'
and exists(select 1 from public.profiles p where p.id=current_id and p.role in ('student','learner','apprentice','barber_apprentice','cosmetology_apprentice'))
and not exists(select 1 from public.user_roles ur left join public.roles r on r.id::text=ur.role_id::text where ur.user_id=current_id and coalesce(r.name,ur.role) in ('admin','super_admin','staff','instructor','program_holder','host_shop','site_coordinator'));
end if;
end if;
if tg_op='DELETE' then return old; end if;
return new;
end; $$;
revoke execute on function public.communication_email_sync_training_trigger() from public,anon,authenticated;
create trigger z_communication_email_training_sync after insert or update or delete on public.apprentices for each row execute function public.communication_email_sync_training_trigger();
create trigger z_communication_email_training_sync after insert or update or delete on public.program_enrollments for each row execute function public.communication_email_sync_training_trigger();
create trigger z_communication_email_training_sync after insert or update or delete on public.user_roles for each row execute function public.communication_email_sync_training_trigger();
