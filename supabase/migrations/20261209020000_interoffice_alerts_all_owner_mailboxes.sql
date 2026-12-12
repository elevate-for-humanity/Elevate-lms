-- Interoffice email alerts: cover EVERY mailbox the owner can read.
--
-- Until now notify_admin_interoffice_inbox() only fired for two mailbox
-- addresses (admissions@ and the owner's personal box). Every other
-- interoffice mailbox the owner owns or is a member of — info@ (146 inbound
-- in the 30 days before 2026-12-09), support@, applications@, enrollment@,
-- students@ and the rest — produced no notification and no SMS at all.
-- Elizabeth's order (2026-12-09): "for every email box on interoffice I
-- should get a notification on my Android and I should be able to read the
-- actual email."
--
-- Change is confined to the mailbox filter: owner resolution moves above
-- it (read-only selects, no side effects) and the two-address allowlist is
-- replaced by an ownership/membership test against the resolved owner.
-- Everything else is byte-identical to 20261203120000: the outbound-copy
-- rule, the one-minute duplicate guard, the in-app notification insert,
-- the settings-read SMS destination (notification_preferences.sms_phone,
-- never hardcoded), the sender+subject+body message, and the outbox
-- ON CONFLICT.
create or replace function public.notify_admin_interoffice_inbox()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare owner_id uuid; notice_id uuid; sms_destination text; sms_message text; email_body text;
begin
if new.direction='outbound' and (new.status<>'sent' or new.sent_by_user_id is not null) then return new; end if;
select n.user_id into owner_id from public.notifications n where n.idempotency_key like 'interoffice:%' order by n.created_at desc limit 1;
if owner_id is null then
select m.owner_user_id into owner_id from public.communication_email_mailboxes m join public.profiles p on p.id=m.owner_user_id where p.role='admin' and m.address='elizabeth.greene-2@elevateforhumanity.org' limit 1;
end if;
if owner_id is null then return new; end if;
if not exists(select 1 from public.communication_email_mailboxes m where m.id=new.mailbox_id and (m.owner_user_id=owner_id or exists(select 1 from public.communication_email_mailbox_members mm where mm.mailbox_id=m.id and mm.user_id=owner_id))) then return new; end if;
-- Login and clock activity already has its own dashboard/SMS notice.
if exists(select 1 from public.notifications n where n.user_id=owner_id and n.title=new.subject and n.idempotency_key like 'interoffice:%' and n.created_at>now()-interval '1 minute') then return new; end if;
insert into public.notifications(user_id,type,title,message,action_url,link,action_label,read,metadata,idempotency_key)
values(owner_id,'info',case when new.direction='outbound' then 'PARIS email copy' else 'New interoffice email' end,coalesce(new.subject,'Email received'),'/phone/email','/phone/email','Open email',false,jsonb_build_object('email_message_id',new.id),'interoffice-inbox:'||new.id::text)
on conflict(idempotency_key) do nothing returning id into notice_id;
if notice_id is not null then
select np.sms_phone into sms_destination from public.notification_preferences np where np.user_id=owner_id;
if sms_destination is not null and btrim(sms_destination)<>'' then
email_body:=coalesce(nullif(btrim(new.text_body),''),nullif(btrim(regexp_replace(regexp_replace(coalesce(new.html_body,''),'<[^>]*>',' ','g'),'\s+',' ','g')),''));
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
end;
$function$;
