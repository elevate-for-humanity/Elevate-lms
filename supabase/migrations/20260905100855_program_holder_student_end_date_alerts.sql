-- 20260905100855_program_holder_student_end_date_alerts: record of the migration applied to production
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


create or replace function public.generate_program_holder_end_date_alerts()
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  rec record;
  alert_count integer := 0;
  days_left integer;
  alert_key text;
  alert_title text;
  alert_message text;
begin
  for rec in
    select
      pe.id as enrollment_id,
      pe.full_name as student_name,
      pe.training_end_date::date as end_date,
      ph.id as holder_id,
      ph.user_id as holder_user_id,
      p.email as holder_email,
      np.email_deadlines,
      np.sms_reminders,
      np.sms_phone
    from public.program_enrollments pe
    join public.program_holders ph on ph.id = pe.program_holder_id
    left join public.profiles p on p.id = ph.user_id
    left join public.notification_preferences np on np.user_id = ph.user_id
    where pe.status in ('active','enrolled','scheduled','ready','funded')
      and pe.training_end_date is not null
      and (pe.training_end_date::date - current_date) in (14,7,3,1,0)
      and ph.user_id is not null
  loop
    days_left := rec.end_date - current_date;
    alert_key := format('program-end:%s:%s:%s', rec.enrollment_id, rec.end_date, days_left);
    alert_title := case when days_left = 0 then
      format('%s training ends today', rec.student_name)
    else
      format('%s has %s day%s remaining', rec.student_name, days_left, case when days_left = 1 then '' else 's' end)
    end;
    alert_message := format(
      '%s must complete all training hours, milestones, progress notes, skills verification, and closeout by %s.',
      rec.student_name,
      to_char(rec.end_date, 'Mon DD, YYYY')
    );

    insert into public.notifications (
      user_id,type,title,message,action_url,action_label,metadata,idempotency_key,
      read,notification_type,priority,recipient_type,status
    ) values (
      rec.holder_user_id,'reminder',alert_title,alert_message,
      '/program-holder/students','Review student progress',
      jsonb_build_object('enrollment_id',rec.enrollment_id,'program_holder_id',rec.holder_id,'training_end_date',rec.end_date,'days_remaining',days_left),
      alert_key,false,'program_end_date',
      case when days_left <= 1 then 'high' else 'normal' end,
      'program_holder','unread'
    )
    on conflict (idempotency_key) do nothing;

    if found then
      alert_count := alert_count + 1;

      if coalesce(rec.email_deadlines,true) and rec.holder_email is not null then
        insert into public.notification_outbox (
          to_email,channel,template_key,template_data,status,entity_type,entity_id,
          type,recipient_id,recipient_email,subject,content,metadata
        ) values (
          rec.holder_email,'email','program_end_alert',
          jsonb_build_object('title',alert_title,'message',alert_message,'action_url','https://app.elevateforhumanity.org/program-holder/students'),
          'queued','program_enrollment',rec.enrollment_id,'program_end_date',
          rec.holder_user_id,rec.holder_email,alert_title,alert_message,
          jsonb_build_object('idempotency_key',alert_key || ':email','program_holder_id',rec.holder_id)
        );
      end if;

      if coalesce(rec.sms_reminders,false) and rec.sms_phone is not null then
        insert into public.notification_outbox (
          to_phone,channel,template_key,template_data,status,entity_type,entity_id,
          type,recipient_id,recipient_phone,content,metadata
        ) values (
          rec.sms_phone,'sms','program_end_alert',
          jsonb_build_object('title',alert_title,'message',alert_message),
          'queued','program_enrollment',rec.enrollment_id,'program_end_date',
          rec.holder_user_id,rec.sms_phone,alert_title || ': ' || alert_message,
          jsonb_build_object('idempotency_key',alert_key || ':sms','program_holder_id',rec.holder_id)
        );
      end if;
    end if;
  end loop;
  return alert_count;
end;
$$;

do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='program-holder-end-date-alerts';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;
  perform cron.schedule(
    'program-holder-end-date-alerts',
    '0 13 * * *',
    'select public.generate_program_holder_end_date_alerts();'
  );
end $$;

comment on function public.generate_program_holder_end_date_alerts() is
'Creates deduplicated in-app alerts and preference-controlled email/SMS outbox entries 14, 7, 3, 1, and 0 days before a Program Holder student training end date.';
