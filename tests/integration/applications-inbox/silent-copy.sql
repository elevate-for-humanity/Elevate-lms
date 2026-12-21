-- Run after silent_applications_inbox_copy. Check existing copy receipts without
-- printing mail, re-sending messages, changing approvals, or retaining writes.
begin;
do $test$
declare
  r record;
  checked integer := 0;
begin
  if has_function_privilege('anon','private.copy_application_inquiry_silently(uuid,text,text)','execute')
    or has_function_privilege('authenticated','private.copy_application_inquiry_silently(uuid,text,text)','execute')
    or not has_function_privilege('service_role','private.copy_application_inquiry_silently(uuid,text,text)','execute')
    then raise exception 'Unexpected silent copy permission'; end if;
  if 2 <> (select count(*) from pg_trigger where tgrelid='public.communication_email_messages'::regclass
    and tgname in ('admin_interoffice_inbox_notice','review_paris_interoffice_mail')
    and tgenabled='O' and pg_get_triggerdef(oid) ilike '%NOT new.silent_internal_copy%')
    then raise exception 'Notification trigger guard missing'; end if;
  for r in select a.id task_id, a.metadata, m.id, m.inbound_event_id, m.text_body, m.thread_id
    from public.ai_tasks a join public.communication_email_messages m
      on m.id::text=a.metadata#>>'{applications_copy,message_id}'
    where m.silent_internal_copy and a.metadata#>>'{applications_copy,state}'='copied'
    order by a.id limit 20
  loop
    if private.copy_application_inquiry_silently(r.task_id,r.inbound_event_id,r.text_body)
        is distinct from r.id then raise exception 'Replay returned a different message'; end if;
    begin
      perform private.copy_application_inquiry_silently(r.task_id,r.inbound_event_id||'0',r.text_body);
      raise exception 'Unexpected acceptance of a mismatched source';
    exception when raise_exception then
      if sqlerrm <> 'Inquiry source mismatch' then raise; end if;
    end;
    if exists(select 1 from public.notifications where idempotency_key='interoffice-inbox:'||r.id)
      or exists(select 1 from public.applicant_outreach_replies where message_id=r.id)
      or (select metadata from public.ai_tasks where id=r.task_id) is distinct from r.metadata
      then raise exception 'Unexpected copy side effect'; end if;
    checked := checked+1;
  end loop;
  if checked=0 then raise exception 'Fixture required: no silent inquiry receipt available'; end if;
end $test$;
rollback;
