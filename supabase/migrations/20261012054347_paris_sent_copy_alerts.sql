-- 20261012054347_paris_sent_copy_alerts: record of the migration applied to production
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

create or replace function public.notify_admin_interoffice_inbox()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_id uuid; notice_id uuid;
begin
if new.direction='outbound' and (new.status<>'sent' or new.sent_by_user_id is not null) then return new; end if;
if not exists(select 1 from public.communication_email_mailboxes m where m.id=new.mailbox_id and m.address in ('admissions@elevateforhumanity.org','elizabeth.greene-2@elevateforhumanity.org')) then return new; end if;
select n.user_id into owner_id from public.notifications n where n.idempotency_key like 'interoffice:%' order by n.created_at desc limit 1;
if owner_id is null then
select m.owner_user_id into owner_id from public.communication_email_mailboxes m join public.profiles p on p.id=m.owner_user_id where p.role='admin' and m.address='elizabeth.greene-2@elevateforhumanity.org' limit 1;
end if;
if owner_id is null then return new; end if;
-- Login and clock activity already has its own dashboard/SMS notice.
if exists(select 1 from public.notifications n where n.user_id=owner_id and n.title=new.subject and n.idempotency_key like 'interoffice:%' and n.created_at>now()-interval '1 minute') then return new; end if;
insert into public.notifications(user_id,type,title,message,action_url,link,action_label,read,metadata,idempotency_key)
values(owner_id,'info',case when new.direction='outbound' then 'PARIS email copy' else 'New interoffice email' end,coalesce(new.subject,'Email received'),'/phone/email','/phone/email','Open email',false,jsonb_build_object('email_message_id',new.id),'interoffice-inbox:'||new.id::text)
on conflict(idempotency_key) do nothing returning id into notice_id;
if notice_id is not null then
insert into public.interoffice_sms_outbox(notification_id,recipient_profile_id,phone,message)
values(notice_id,owner_id,'+13173143757','New interoffice email. Check your Admin dashboard and mailbox.')
on conflict(notification_id) do nothing;
end if;
return new;
end; $$;
revoke execute on function public.notify_admin_interoffice_inbox() from public,anon,authenticated;
drop trigger if exists admin_interoffice_inbox_notice on public.communication_email_messages;
create trigger admin_interoffice_inbox_notice after insert or update of status on public.communication_email_messages for each row execute function public.notify_admin_interoffice_inbox();
