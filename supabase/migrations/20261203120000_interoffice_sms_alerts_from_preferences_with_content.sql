-- Interoffice email SMS alerts: destination from the owner's own setting,
-- and the text carries the message.
--
-- Until now notify_admin_interoffice_inbox() (created out of band in
-- production; the outbox table itself was only recorded after the fact in
-- 20261125191000) queued its SMS companion to a phone number written into
-- the function body, ignoring the owner's notification_preferences, and the
-- text was a bare "check your dashboard" notice. Elizabeth's order
-- (2026-12-03): the alert destination is the number in her setting, and an
-- alert must read the message — sender, subject and body for email.
--
-- Behavior preserved exactly: mailbox filter, owner resolution, the
-- one-minute duplicate guard, the in-app notification insert, and the
-- outbox ON CONFLICT. Only the SMS companion changes:
-- - destination = public.notification_preferences.sms_phone of the owner;
--   when no preference is set, NO SMS row is queued (fail safe — never a
--   hardcoded fallback number);
-- - message = header + From + Subject + body (text body preferred,
--   tag-stripped HTML fallback), capped at 1800 characters, matching the
--   full-message standard of the interoffice push alerts.
create or replace function public.notify_admin_interoffice_inbox()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare owner_id uuid; notice_id uuid; sms_destination text; sms_message text; email_body text;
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
select np.sms_phone into sms_destination from public.notification_preferences np where np.user_id=owner_id;
if sms_destination is not null and btrim(sms_destination)<>'' then
email_body:=coalesce(nullif(btrim(new.text_body),''),nullif(btrim(regexp_replace(regexp_replace(coalesce(new.html_body,''),'<[^>]*>',' ','g'),'\\s+',' ','g')),''));
sms_message:=left(
  (case when new.direction='outbound' then 'PARIS email copy' else 'New interoffice email' end)
  || E'\nFrom: ' || coalesce(nullif(btrim(new.sender_name),''),'') || case when nullif(btrim(new.sender_name),'') is not null and new.sender_email is not null then ' <'||new.sender_email||'>' else coalesce(new.sender_email,'Unknown sender') end
  || E'\nSubject: ' || coalesce(new.subject,'(no subject)')
  || case when email_body is not null then E'\n' || email_body else '' end
, 1800);
insert into public.interoffice_sms_outbox(notification_id,recipient_profile_id,phone,message)
values(notice_id,owner_id,sms_destination,sms_message)
on conflict(notification_id) do nothing;
end if;
end if;
return new;
end; $function$;

-- The trigger binding already exists in production; create it only where
-- missing so the reviewed path delivers the whole feature on any database.
do $$
begin
if not exists(select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where t.tgname='admin_interoffice_inbox_notice' and n.nspname='public' and c.relname='communication_email_messages') then
create trigger admin_interoffice_inbox_notice
after insert or update of status on public.communication_email_messages
for each row execute function public.notify_admin_interoffice_inbox();
end if;
end $$;
