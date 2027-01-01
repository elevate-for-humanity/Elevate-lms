-- 20261009174944_applicant_outreach_reply_lead_archive: record of the migration applied to production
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

create or replace function public.record_applicant_outreach_reply(p_message_id uuid,p_contact_id uuid,p_outcome text)
returns boolean language plpgsql security definer set search_path=public as $$
declare c public.applicant_outreach_contacts; m public.communication_email_messages;
begin
 if p_outcome not in ('interested','not_interested','needs_follow_up') then raise exception 'Invalid outcome'; end if;
 select * into c from public.applicant_outreach_contacts where id=p_contact_id and send_status='accepted' for update;
 select * into m from public.communication_email_messages where id=p_message_id and direction='inbound';
 if c.id is null or m.id is null or lower(trim(m.sender_email))<>c.email or m.received_at<c.sent_at then raise exception 'Reply does not match an accepted outreach contact'; end if;
 insert into public.applicant_outreach_replies(message_id,inbound_event_key,contact_id,outcome,followup_status)
 values(p_message_id,coalesce(regexp_replace(m.inbound_event_id,':[a-f0-9-]{36}$','','i'),m.id::text),p_contact_id,p_outcome,case when p_outcome='interested' then 'pending' else 'not_required' end)
 on conflict do nothing;
 if not found then return false; end if;
 update public.applicant_outreach_contacts set interest=p_outcome,replied_at=m.received_at,
 archived_at=case when p_outcome='not_interested' then now() else archived_at end where id=c.id;
 update public.applications set outreach_interest=p_outcome,updated_at=now(),
 status=case when p_outcome='not_interested' and status in ('submitted','pending_funding','pending_admin_review','pending_workone','funding_review','scheduled','in_review','under_review','waitlisted') then 'withdrawn' else status end,
 next_step=case when p_outcome='interested' then 'PARIS enrollment follow-up: review program links and funding/payment options' when p_outcome='needs_follow_up' then 'PARIS: clarify applicant reply' else next_step end
 where id in(select (r->>'id')::uuid from jsonb_array_elements(c.source_records) r where r->>'table'='applications');
 update public.program_holder_students set outreach_interest=p_outcome,updated_at=now(),
 status=case when p_outcome='not_interested' and status in ('applied','pending') then 'withdrawn' else status end
 where id in(select (r->>'id')::uuid from jsonb_array_elements(c.source_records) r where r->>'table'='program_holder_students');
 if p_outcome='not_interested' then
  update public.leads set status='archived',updated_at=now()
  where id in(select (r->>'id')::uuid from jsonb_array_elements(c.source_records) r where r->>'table'='leads');
 end if;
 return true;
end $$;
revoke all on function public.record_applicant_outreach_reply(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_applicant_outreach_reply(uuid,uuid,text) to service_role;
