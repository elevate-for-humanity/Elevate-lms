-- 20261111014457_hold_workone_and_partner_interoffice_outreach_for_owner_review: record of the migration applied to production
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

create or replace function private.outreach_review_category(recipients text[], content_text text) returns text
language plpgsql stable security invoker set search_path='' as $$
begin
 if not exists(select 1 from unnest(recipients) r where r not like '%@elevateforhumanity.org' and r not like '%.elevateforhumanity.org' and r not in ('elevate4humanityedu@gmail.com','elevateforhumanity@gmail.com')) then return null; end if;
 if concat_ws(' ',array_to_string(recipients,' '),content_text) ~* '(work[[:space:]-]?one|workforce[[:space:]]+(development|board)|career[[:space:]]+navigator|\mWIOA\M|financial award analysis)' or exists (
 select 1 from public.communication_email_messages h where lower(h.sender_email)=any(recipients) and h.direction='inbound' and concat_ws(' ',h.sender_name,h.text_body) ~* '(work[[:space:]-]?one|career navigator.{0,100}workforce)') then return 'WorkOne'; end if;
 if content_text ~* '(partner(ship|ing)|host[[:space:]-]+shop|employer[[:space:]-]+agreement|memorandum of understanding|\mMOU\M)' or exists(select 1 from public.partners p where lower(p.contact_email)=any(recipients)) or exists(select 1 from public.program_holders p where lower(p.contact_email)=any(recipients)) then return 'Partnership'; end if;
 return null;
end $$;
create or replace function private.owner_outreach_review_notice(box uuid, thread_ref uuid, review_id uuid, category text,recipients text[],subject_line text, proposed_body text, create_draft boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid;
begin
 select id into strict owner_id from public.profiles where lower(email)='elevate4humanityedu@gmail.com' and role='admin';
 if create_draft then
 insert into public.communication_email_drafts(id,mailbox_id,user_id,thread_id,to_text,subject,body) values(review_id,box,owner_id,thread_ref,array_to_string(recipients,','),subject_line,coalesce(proposed_body,'')) on conflict(id) do nothing;
 end if;
 insert into public.notifications(user_id,type,title,message,action_url,action_label,metadata,idempotency_key,read)
 values(owner_id,'message',category || ' email requires your approval',subject_line || ' — ' || array_to_string(recipients,', ') || '. Review this case and its attachments before sending.',
 'https://app.elevateforhumanity.org/communications/email?mailboxId='||box,'Review interoffice email',
 jsonb_build_object('alert_kind','email','draft_id',case when create_draft then review_id end,'thread_id',thread_ref,'approval_required',true,'category',category),'email:owner-review:'||review_id,false) on conflict(idempotency_key) do nothing;
end $$;
create or replace function private.review_paris_interoffice_mail() returns trigger language plpgsql security invoker set search_path='' as $$
declare recipients text[]; category text; last_inbound text; key_id uuid;
begin
 if new.direction='inbound' then
   if not exists(select 1 from public.communication_email_mailboxes b where b.id=new.mailbox_id and b.paris_enabled and b.active) then return new; end if;
   recipients:=array[lower(new.sender_email)];
   category:=private.outreach_review_category(recipients,concat_ws(' ',new.sender_name,new.subject,new.text_body));
   if category is not null then
     key_id:=md5(concat_ws('|','incoming-owner-review',new.mailbox_id,coalesce(new.inbound_event_id,new.id::text)))::uuid;
     perform private.owner_outreach_review_notice(new.mailbox_id,new.thread_id,key_id,category,recipients,case when new.subject ilike 're:%' then new.subject else 'Re: '||new.subject end,'Thank you for your message. We have received it and will follow up after review.',true);
   end if;
   return new;
 end if;
 if new.direction<>'outbound' or new.status<>'pending' or new.sent_by_user_id is not null or not(coalesce(new.inbound_event_id,'') like '%:paris-mail' or coalesce(new.inbound_event_id,'') like 'outbox:%' or coalesce(new.sender_name,'') ~* '(^| )PARIS( |$)') then return new; end if;
 select array_agg(lower(trim(r))) into recipients from unnest(coalesce(new.to_addresses,'{}')||coalesce(new.cc_addresses,'{}')||coalesce(new.bcc_addresses,'{}')) r;
 select concat_ws(' ',m.sender_name,m.subject,m.text_body) into last_inbound from public.communication_email_messages m where m.thread_id=new.thread_id and m.direction='inbound' order by m.created_at desc limit 1;
 category:=private.outreach_review_category(recipients,concat_ws(' ',new.subject,new.text_body,last_inbound));
 if category is null then return new; end if;
 key_id:=md5(concat_ws('|','paris-owner-review',new.mailbox_id,coalesce(new.inbound_event_id,new.id::text)))::uuid;
 perform private.owner_outreach_review_notice(new.mailbox_id,new.thread_id,key_id,category,recipients,new.subject,new.text_body,true);
 return null;
end $$;
create or replace function private.review_paris_outbox() returns trigger language plpgsql security invoker set search_path='' as $$
declare category text;
begin
 if new.status<>'pending' then return new; end if;
 category:=private.outreach_review_category(array[lower(new.recipient_email)],concat_ws(' ',new.subject,new.body));
 if category is null then return new; end if;
 perform private.owner_outreach_review_notice(new.mailbox_id,null,md5(concat_ws('|','queue-owner-review',new.campaign_key,lower(new.recipient_email)))::uuid,category,array[new.recipient_email],new.subject,new.body,true);
 return null;
end $$;
revoke all on function private.outreach_review_category(text[],text), private.owner_outreach_review_notice(uuid,uuid,uuid,text,text[],text,text,boolean), private.review_paris_interoffice_mail(), private.review_paris_outbox() from public,anon,authenticated;
grant execute on function private.outreach_review_category(text[],text), private.owner_outreach_review_notice(uuid,uuid,uuid,text,text[],text,text,boolean) to service_role;
create trigger review_paris_interoffice_mail before insert on public.communication_email_messages for each row execute function private.review_paris_interoffice_mail();
create trigger review_paris_outbox before insert on public.communication_email_outbox for each row execute function private.review_paris_outbox();
