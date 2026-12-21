-- Only service-side, explicitly marked inquiry copies can skip inbox fan-out.
-- Real mail, including SMTP events with a similar prefix, keeps normal delivery.
set local lock_timeout = '3s';
alter table public.communication_email_messages
  add column if not exists silent_internal_copy boolean not null default false;

do $guard$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.communication_email_messages'::regclass
      and conname='communication_email_silent_copy_scope') then
    alter table public.communication_email_messages add constraint communication_email_silent_copy_scope
      check (not silent_internal_copy or (
        direction='inbound' and status='received' and sent_by_user_id is null
        and inbound_event_id is not null
        and inbound_event_id ~ '^application-inbox-copy:gmail:link_[0-9a-f]+:[0-9a-f]+$'
        and sender_email='noreply@elevateforhumanity.org'
        and subject like 'New Program Inquiry — %'
        and to_addresses=array['applications@elevateforhumanity.org']::text[]
      ));
  end if;
end $guard$;

create or replace trigger admin_interoffice_inbox_notice
  after insert or update of status on public.communication_email_messages
  for each row when (not new.silent_internal_copy)
  execute function public.notify_admin_interoffice_inbox();

create or replace trigger review_paris_interoffice_mail
  before insert on public.communication_email_messages
  for each row when (not new.silent_internal_copy)
  execute function private.review_paris_interoffice_mail();

-- The task anchors the Gmail event and the matching CRM lead. Never ingest a
-- reply draft or call the SMTP handler to file an already delivered inquiry.
create or replace function private.copy_application_inquiry_silently(
  p_task_id uuid, p_event_id text, p_plain_text text
) returns uuid language plpgsql security invoker set search_path = '' as $copy$
declare
  meta jsonb;
  dest uuid;
  thread_key uuid;
  message_key uuid;
  received timestamptz;
  dest_address constant text := 'applications@elevateforhumanity.org';
begin
  select metadata into strict meta from public.ai_tasks where id=p_task_id for update;
  if p_event_id is null or p_event_id is distinct from meta#>>'{applications_copy,inbound_event_id}'
     or p_event_id is distinct from 'application-inbox-copy:gmail:'||(meta->>'link_id')||':'||(meta->>'original_message_id')
     or coalesce(meta#>>'{applications_copy,state}','') not in ('pending','blocked','copied')
     or meta->>'sender' is distinct from 'noreply@elevateforhumanity.org'
     or coalesce(meta->>'subject','') not like 'New Program Inquiry — %'
     or p_plain_text is null or length(p_plain_text) not between 1 and 32768
     or not exists (select 1 from public.leads l where l.id=(meta->>'lead_id')::uuid
       and lower(l.email)=lower(meta->>'applicant_email')
       and strpos(lower(p_plain_text),lower(l.email))>0
       and strpos(p_plain_text,l.id::text)>0)
  then raise exception 'Inquiry source mismatch'; end if;
  received := (meta->>'source_timestamp')::timestamptz;
  if received is null then raise exception 'Missing receipt time'; end if;
  select id into strict dest from public.communication_email_mailboxes
    where active and address = dest_address for share;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id,0));
  select id into message_key from public.communication_email_messages
    where inbound_event_id=p_event_id and mailbox_id=dest and silent_internal_copy
      and text_body=p_plain_text and subject=meta->>'subject' and received_at=received;
  if message_key is null then
    if meta#>>'{applications_copy,state}'='copied' then raise exception 'Copy receipt mismatch'; end if;
    insert into public.communication_email_threads
      (mailbox_id,subject,normalized_subject,last_message_at,message_count,folder)
      values (dest,meta->>'subject',lower(btrim(meta->>'subject')),received,1,'inbox')
      returning id into thread_key;
    -- A conflicting event rolls back the thread as well.
    insert into public.communication_email_messages
      (thread_id,mailbox_id,direction,status,inbound_event_id,sender_email,sender_name,
       to_addresses,subject,text_body,received_at,silent_internal_copy)
      values (thread_key,dest,'inbound','received',p_event_id,meta->>'sender',
        'Program inquiry (internal copy)',array[dest_address],meta->>'subject',p_plain_text,received,true)
      returning id into message_key;
  end if;
  if meta#>>'{applications_copy,state}' is distinct from 'copied' then
    update public.ai_tasks set metadata=jsonb_set(meta,'{applications_copy}',
      (meta->'applications_copy')||jsonb_build_object('state','copied','silent',true,
      'message_id',message_key,'copied_at',now())) where id=p_task_id;
  elsif meta#>>'{applications_copy,message_id}' is distinct from message_key::text then
    raise exception 'Copy receipt mismatch';
  end if;
  return message_key;
end $copy$;
revoke all on function private.copy_application_inquiry_silently(uuid,text,text) from public,anon,authenticated;
grant execute on function private.copy_application_inquiry_silently(uuid,text,text) to service_role;
