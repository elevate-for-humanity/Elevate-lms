-- 20261107053221_owner_activity_upload_review: record of the migration applied to production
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

-- Owner-authorized application/voicemail inboxes and durable upload activity.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

insert into public.communication_email_mailboxes(address,display_name,mailbox_kind,active,paris_enabled)
values ('applications@elevateforhumanity.org','Applications','department',true,true),
       ('voicemail@elevateforhumanity.org','Voicemail transcripts','department',true,false)
on conflict(lower(address)) do update set display_name=excluded.display_name,active=true,paris_enabled=excluded.paris_enabled;
insert into public.communication_email_mailbox_members(mailbox_id,user_id,access_level)
select m.id,p.id,'owner' from public.communication_email_mailboxes m cross join public.profiles p
where m.address in ('applications@elevateforhumanity.org','voicemail@elevateforhumanity.org')
and lower(p.email) in ('elevate4humanityedu@gmail.com','curvaturebodysculpting@gmail.com') and p.role in ('admin','super_admin')
on conflict(mailbox_id,user_id) do update set access_level='owner';

create or replace function private.owner_inbox_message(p_address text,p_key text,p_subject text,p_body text,p_sender text default 'paris@elevateforhumanity.org')
returns void language plpgsql security definer set search_path='' as $$
declare box uuid; thread uuid;
begin
 select id into box from public.communication_email_mailboxes where address=p_address and active;
 if box is null then raise exception 'Designated owner inbox unavailable'; end if;
 if exists(select 1 from public.communication_email_messages where inbound_event_id=p_key) then
   update public.communication_email_messages set text_body=p_body,subject=p_subject where inbound_event_id=p_key and mailbox_id=box;
   return;
 end if;
 insert into public.communication_email_threads(mailbox_id,subject,normalized_subject,message_count)
 values(box,p_subject,p_key,1) returning id into thread;
 insert into public.communication_email_messages(thread_id,mailbox_id,direction,status,inbound_event_id,sender_email,sender_name,to_addresses,subject,text_body,received_at)
 values(thread,box,'inbound','received',p_key,p_sender,'PARIS · Elevate',array[p_address],p_subject,p_body,now());
 insert into public.notifications(user_id,type,title,message,action_url,action_label,idempotency_key,read)
 select user_id,'message',p_subject||' · '||p_address,left(p_body,200),
 'https://admin.elevateforhumanity.org/phone/email?mailboxId='||box,'Open inbox',p_key||':'||user_id,false
 from public.communication_email_mailbox_members where mailbox_id=box
 on conflict(idempotency_key) do nothing;
end $$;
revoke all on function private.owner_inbox_message(text,text,text,text,text) from public,anon,authenticated;

create table if not exists public.owner_activity_events(
 id uuid primary key default gen_random_uuid(), event_key text not null unique,
 kind text not null check(kind in ('application','upload','document')),
 source_table text not null,source_id uuid not null,
 snapshot jsonb not null default '{}',state text not null default 'queued' check(state in ('queued','processing','reviewed','failed')),
 attempts integer not null default 0,claim_token uuid,claimed_at timestamptz,
 result jsonb,created_at timestamptz not null default now(),reviewed_at timestamptz
);
alter table public.owner_activity_events enable row level security;
revoke all on public.owner_activity_events from public,anon,authenticated;
grant all on public.owner_activity_events to service_role;
create index if not exists owner_activity_pending on public.owner_activity_events(state,created_at);

create or replace function private.capture_owner_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare j jsonb:=to_jsonb(new); oldj jsonb; k text; kind text:=tg_argv[0]; eid uuid; body text; path text;
begin
 if tg_op='UPDATE' then
  oldj:=to_jsonb(old);
  if kind='upload' and j->>'version' is not distinct from oldj->>'version' and j->>'metadata' is not distinct from oldj->>'metadata' then return new; end if;
  if kind='document' and coalesce(j->>'file_url',j->>'file_path',j->>'storage_path',j->>'url') is not distinct from coalesce(oldj->>'file_url',oldj->>'file_path',oldj->>'storage_path',oldj->>'url') then return new; end if;
 end if;
 path:=coalesce(j->>'file_url',j->>'file_path',j->>'storage_path',j->>'url','');
 if kind='document' and path='' then return new; end if;
 k:=kind||':'||tg_table_name||':'||(j->>'id')||':'||md5(case when kind='upload' then coalesce(j->>'version',j->>'updated_at',j->>'created_at') when kind='document' then path else '' end);
 insert into public.owner_activity_events(event_key,kind,source_table,source_id,snapshot)
 values(k,kind,tg_table_name,(j->>'id')::uuid,
  case when kind='upload' then jsonb_build_object('bucket',j->>'bucket_id','path',j->>'name','version',j->>'version','metadata',j->'metadata')
  else jsonb_build_object('path',path,'bucket',coalesce(j->>'storage_bucket','documents'),'document_type',j->>'document_type','status',j->>'status') end)
 on conflict(event_key) do nothing returning id into eid;
 if eid is null then return new; end if;
 body:=case when kind='application' then 'New '||replace(tg_table_name,'_',' ')||'. Reference: '||(j->>'id')
 else 'New upload recorded in '||tg_table_name||'. Reference: '||(j->>'id') end;
 insert into public.staff_notifications(type,title,message,severity,metadata)
 values('owner_'||kind,case when kind='application' then 'New application' else 'New upload' end,body,'info',jsonb_build_object('event_id',eid,'source_table',tg_table_name,'source_id',j->>'id'));
 -- Object events cover Supabase uploads; document events also cover external storage.
 if kind in ('application','upload') or (kind='document' and path like 'https://%') then
  insert into public.notification_outbox(to_email,template_key,template_data,entity_type,entity_id,notification_key)
  values('elevate4humanityedu@gmail.com','ellie_reminder',jsonb_build_object('recipient_name','Elizabeth','message',body||E'\nOpen the designated inbox at https://admin.elevateforhumanity.org/phone/email'),'owner_activity',eid,k)
  on conflict do nothing;
 end if;
 if kind='application' then
  perform private.owner_inbox_message('applications@elevateforhumanity.org',k,'New '||replace(tg_table_name,'_',' '),
   body||E'\nApplicant: '||coalesce(j->>'full_name',j->>'contact_name',j->>'business_name',j->>'organization_name','See application')||
   E'\nEmail: '||coalesce(j->>'email',j->>'contact_email','See application')||E'\nReview the saved application in Admin.',coalesce(nullif(j->>'email',''),nullif(j->>'contact_email',''),'paris@elevateforhumanity.org'));
  update public.owner_activity_events set state='reviewed',reviewed_at=now(),result='{"captured":true}' where id=eid;
 end if;
 return new;
end $$;
revoke all on function private.capture_owner_activity() from public,anon,authenticated;

do $$ declare t text; begin
 foreach t in array array['applications','host_shop_applications','program_holder_applications','employer_applications','partner_applications','barbershop_partner_applications'] loop
  if to_regclass('public.'||t) is not null then
   execute format('drop trigger if exists owner_application_activity on public.%I',t);
   execute format('create trigger owner_application_activity after insert on public.%I for each row execute function private.capture_owner_activity(''application'')',t);
  end if;
 end loop;
 foreach t in array array['documents','partner_documents','program_holder_documents','host_shop_documents','uploaded_documents','employee_documents','student_binder_documents','binder_documents','tax_document_uploads'] loop
  if to_regclass('public.'||t) is not null then
   execute format('drop trigger if exists owner_document_activity on public.%I',t);
   execute format('create trigger owner_document_activity after insert or update on public.%I for each row execute function private.capture_owner_activity(''document'')',t);
  end if;
 end loop;
end $$;
drop trigger if exists owner_storage_activity on storage.objects;
create trigger owner_storage_activity after insert or update on storage.objects for each row execute function private.capture_owner_activity('upload');

create or replace function public.claim_owner_activity(p_token uuid,p_limit integer default 10)
returns setof public.owner_activity_events language sql security definer set search_path='' as $$
 update public.owner_activity_events e set state='processing',claim_token=p_token,claimed_at=now(),attempts=e.attempts+1
 where e.id in (select id from public.owner_activity_events where (state='queued' or (state='processing' and claimed_at<now()-interval '15 minutes')) and attempts<3 order by created_at for update skip locked limit least(greatest(p_limit,1),20)) returning e.*;
$$;
revoke all on function public.claim_owner_activity(uuid,integer) from public,anon,authenticated;
grant execute on function public.claim_owner_activity(uuid,integer) to service_role;

create or replace function private.voicemail_to_designated_inbox() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.transcription is not distinct from old.transcription and new.summary is not distinct from old.summary then return new; end if;
 perform private.owner_inbox_message('voicemail@elevateforhumanity.org','voicemail:'||new.id,
  case when nullif(trim(new.transcription),'') is null then 'Voicemail — transcription pending' else 'Voicemail — transcript ready' end,
  'Caller: '||coalesce(new.phone_number,'Unknown')||E'\nMessage reference: '||new.id||E'\n'||
  coalesce(nullif(trim(new.transcription),''),'Transcription is pending. The original recording remains available in the secure phone inbox.')||E'\nOpen: https://admin.elevateforhumanity.org/phone/inbox');
 return new;
end $$;
revoke all on function private.voicemail_to_designated_inbox() from public,anon,authenticated;
drop trigger if exists owner_voicemail_inbox on public.voicemails;
create trigger owner_voicemail_inbox after insert or update of transcription,summary on public.voicemails for each row execute function private.voicemail_to_designated_inbox();

-- Update the existing owner-only forwarding policy, retaining its tenant/extension checks.
do $$ declare definition text; begin
 select pg_get_functiondef(oid) into definition from pg_proc where oid='public.enforce_admin_cell_forwarding()'::regprocedure;
 execute replace(definition,'+13177607908','+13179562748');
end $$;
update public.communication_extensions e set admin_external_fallback=true,external_fallback_number='+13179562748',ring_seconds=25,updated_at=now()
from public.communication_workspaces w join public.phone_systems s on s.id=w.phone_system_id
where e.workspace_id=w.id and e.extension='0' and s.tenant_id is null;
update public.phone_systems set voicemail_enabled=true,voicemail_transcription_enabled=true where tenant_id is null;
