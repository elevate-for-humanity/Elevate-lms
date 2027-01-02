-- 20261107073455_automatic_interoffice_filing: record of the migration applied to production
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

-- Owner-authorized shared mailbox filing. No deletion, retention limit or access expansion.
create or replace function public.seed_interoffice_filing_folders() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.communication_email_folders(mailbox_id,name)
 select new.id,n from unnest(array['Read','Replied','PARIS Replies']) n
 on conflict(mailbox_id,name) do nothing;
 return new;
end $$;
revoke all on function public.seed_interoffice_filing_folders() from public,anon,authenticated;
create trigger seed_interoffice_filing_folders after insert on public.communication_email_mailboxes
for each row execute function public.seed_interoffice_filing_folders();
insert into public.communication_email_folders(mailbox_id,name)
select m.id,n from public.communication_email_mailboxes m
cross join unnest(array['Read','Replied','PARIS Replies']) n
on conflict(mailbox_id,name) do nothing;

create or replace function public.file_read_interoffice_conversation() returns trigger
language plpgsql security definer set search_path='' as $$
declare box uuid; latest_inbound timestamptz; target uuid;
begin
 select t.mailbox_id into box from public.communication_email_threads t where t.id=new.thread_id;
 -- Reads are per person, while filing is shared by the authorized mailbox team.
 if not exists(select 1 from public.communication_email_mailbox_members m where m.mailbox_id=box and m.user_id=new.user_id) then return new; end if;
 select max(coalesce(m.received_at,m.created_at)) into latest_inbound
 from public.communication_email_messages m where m.thread_id=new.thread_id and m.direction='inbound';
 if latest_inbound is null or new.read_at < latest_inbound then return new; end if;
 select f.id into target from public.communication_email_folders f where f.mailbox_id=box and f.name='Read';
 if target is null then return new; end if;
 update public.communication_email_threads set folder='archive',custom_folder_id=target
 where id=new.thread_id and mailbox_id=box and folder='inbox';
 return new;
end $$;
revoke all on function public.file_read_interoffice_conversation() from public,anon,authenticated;
create trigger file_read_interoffice_conversation after insert or update of read_at
on public.communication_email_thread_reads for each row execute function public.file_read_interoffice_conversation();

create or replace function public.file_replied_interoffice_conversation() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid; latest_inbound timestamptz; target_name text;
begin
 if new.direction <> 'outbound' or new.status <> 'sent' then return new; end if;
 select max(coalesce(m.received_at,m.created_at)) into latest_inbound from public.communication_email_messages m
 where m.thread_id=new.thread_id and m.mailbox_id=new.mailbox_id and m.direction='inbound';
 if latest_inbound is null or coalesce(new.sent_at,new.created_at) < latest_inbound then return new; end if;
 target_name := case when new.sender_name like 'PARIS%' or new.inbound_event_id like '%:paris-mail'
 or exists(select 1 from public.communication_email_outbox o where 'outbox:'||o.id::text=new.inbound_event_id and o.campaign_key like 'paris-followup-%')
 then 'PARIS Replies' else 'Replied' end;
 select f.id into target from public.communication_email_folders f where f.mailbox_id=new.mailbox_id and f.name=target_name;
 if target is null then return new; end if;
 update public.communication_email_threads t set folder='archive',custom_folder_id=target
 where t.id=new.thread_id and t.mailbox_id=new.mailbox_id
 and (t.folder='inbox' or (t.folder='archive' and t.custom_folder_id in
 (select f.id from public.communication_email_folders f where f.mailbox_id=new.mailbox_id and f.name in ('Read','Replied','PARIS Replies'))));
 return new;
end $$;
revoke all on function public.file_replied_interoffice_conversation() from public,anon,authenticated;
create trigger file_replied_interoffice_conversation after insert or update of status
on public.communication_email_messages for each row execute function public.file_replied_interoffice_conversation();
