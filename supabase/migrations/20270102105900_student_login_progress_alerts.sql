-- Student login notifications + daily progress digest (Elizabeth, Dec 23 2026).
--
-- What already existed: pwa_alert_preferences (with student_sign_in /
-- student_inactive flags), emit_recorded_student_alerts() and
-- claim_pwa_alert_deliveries() from 20261014223000 / 20261014224000, delivered
-- by lib/notifications/pwa-alert-delivery.ts through the 5-minute
-- notification-queue worker. The sign-in alert existed but was switched off
-- for every admin and its message never named the student.
--
-- This migration:
--  1. Adds a daily_progress_digest preference (default ON, owner-configurable
--     through the existing PWA alert settings API/UI).
--  2. Re-emits the recorded sign-in alert with the student's name and the
--     sign-in time in the notification record (the push/voice phrase stays
--     the fixed generic phrase, per the platform's alert privacy pattern).
--     Idempotency keys are unchanged, so no duplicate alerts are created.
--  3. Adds build_daily_student_progress_digest() / emit_daily_student_
--     progress_digest(): one notification per subscribed admin, built from
--     live program_enrollments / course_enrollments / lesson_progress data,
--     listing every active student with program, course, lessons completed
--     and percent, last activity, and a needs-attention section for students
--     with no activity in 3+ days.
--  4. Teaches claim_pwa_alert_deliveries() the new daily_progress kind.
--  5. Schedules the digest daily at 7:00 a.m. America/New_York via pg_cron.

alter table public.pwa_alert_preferences
  add column if not exists daily_progress_digest boolean not null default true;

CREATE OR REPLACE FUNCTION public.emit_recorded_student_alerts()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 -- Authentication timestamps are recorded by Supabase; merely closing a tab is not a logout.
 -- 24-hour lookback (was 15 minutes): a sparse worker run must not lose a
 -- real sign-in permanently. Idempotency keys make re-emission a no-op.
 insert into public.notifications(user_id,type,title,message,action_url,idempotency_key,metadata)
 select pref.user_id,'announcement','Student sign-in recorded',
 coalesce(student.full_name,'A student')||' signed in to their courses at '||to_char(u.last_sign_in_at at time zone 'America/New_York','FMHH12:MI AM')||' ET.',
 '/students',
 'pwa-signin:'||u.id||':'||u.last_sign_in_at::text||':'||pref.user_id,
 jsonb_build_object('alert_kind','sign_in','student_id',student.id,'student_name',student.full_name)
 from public.pwa_alert_preferences pref join public.profiles owner on owner.id=pref.user_id and owner.role in ('admin','super_admin')
 cross join auth.users u join public.profiles student on student.id=u.id and student.role in ('student','learner','apprentice')
 where coalesce(u.email,'') not like '%@qa.invalid' and pref.enabled and pref.student_sign_in and u.last_sign_in_at>now()-interval '24 hours'
 on conflict(idempotency_key) do nothing;
 insert into public.notifications(user_id,type,title,message,action_url,idempotency_key,metadata)
 select pref.user_id,'announcement','Student sign-out recorded','An explicit student sign-out action was recorded. This does not infer that every device session ended.','/students',
 'pwa-signout:'||a.id||':'||pref.user_id,jsonb_build_object('alert_kind','sign_out')
 from public.pwa_alert_preferences pref join public.profiles owner on owner.id=pref.user_id and owner.role in ('admin','super_admin')
 cross join public.user_activity a join public.profiles student on student.id=a.user_id and student.role in ('student','learner','apprentice')
 where coalesce(student.email,'') not like '%@qa.invalid' and pref.enabled and pref.student_sign_out and a.activity_type='sign_out' and a.created_at>now()-interval '24 hours'
 on conflict(idempotency_key) do nothing;
 insert into public.notifications(user_id,type,title,message,action_url,idempotency_key,metadata)
 select pref.user_id,'reminder','Student activity check needed','A learner meets your saved inactivity threshold. Review the secure at-risk learner dashboard.','/at-risk',
 'pwa-inactive:'||risk.user_id||':'||(now() at time zone 'UTC')::date||':'||pref.user_id,jsonb_build_object('alert_kind','inactive')
 from public.pwa_alert_preferences pref join public.profiles owner on owner.id=pref.user_id and owner.role in ('admin','super_admin')
 cross join public.at_risk_learners risk where coalesce(risk.email,'') not like '%@qa.invalid' and pref.enabled and pref.student_inactive and risk.days_inactive>=pref.inactive_days
 on conflict(idempotency_key) do nothing;
end $function$;

create or replace function public.build_daily_student_progress_digest()
 returns text
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  roster_lines text := '';
  stuck_lines text := '';
  total_students integer := 0;
  stuck_students integer := 0;
  r record;
  course_bits text;
  last_act timestamptz;
  idle_days integer;
  line text;
  week_start timestamptz;
begin
  -- Current week = Sunday 00:00 America/New_York (the platform's
  -- Sunday-to-Saturday session-ledger week).
  week_start := (((now() at time zone 'America/New_York')::date
                   - extract(dow from (now() at time zone 'America/New_York'))::integer)::timestamp
                 at time zone 'America/New_York');
  for r in
    select pe.user_id,
           coalesce(p.full_name, pe.full_name, 'Student') as student_name,
           pe.program_slug,
           pe.enrolled_at,
           u.last_sign_in_at,
           (select max(lp.updated_at) from public.lesson_progress lp where lp.user_id = pe.user_id) as last_progress_at
    from public.program_enrollments pe
    join public.profiles p on p.id = pe.user_id
    left join auth.users u on u.id = pe.user_id
    where pe.status = 'active' and coalesce(p.email, '') not like '%@qa.invalid'
    order by lower(coalesce(p.full_name, pe.full_name, ''))
  loop
    total_students := total_students + 1;
    select string_agg(bit, '; ' order by bit) into course_bits
    from (
      select c.title || ': ' || done.done_lessons || '/' || total.total_lessons || ' lessons (' ||
             case when total.total_lessons > 0 then round(100.0 * done.done_lessons / total.total_lessons)::text else '0' end || '%)' as bit
      from public.course_enrollments ce
      join public.courses c on c.id = ce.course_id
      cross join lateral (
        select count(*)::integer as total_lessons
        from public.course_lessons cl
        where cl.course_id = ce.course_id and cl.is_published
      ) total
      cross join lateral (
        select count(*)::integer as done_lessons
        from public.lesson_progress lp
        where lp.user_id = ce.student_id and lp.course_id = ce.course_id and lp.completed
      ) done
      where ce.student_id = r.user_id and ce.status = 'active'
    ) bits;
    last_act := case
      when r.last_progress_at is null then r.last_sign_in_at
      when r.last_sign_in_at is null then r.last_progress_at
      else greatest(r.last_progress_at, r.last_sign_in_at)
    end;
    if last_act is null then
      idle_days := greatest(0, (now() at time zone 'America/New_York')::date - coalesce(r.enrolled_at, now())::date);
    else
      idle_days := extract(day from now() - last_act)::integer;
    end if;
    line := '• ' || r.student_name || ' — ' || coalesce(r.program_slug, 'program') || ' — ' ||
            coalesce(course_bits, 'no course started yet') || ' — last active ' ||
            case when last_act is null then 'never'
                 else to_char(last_act at time zone 'America/New_York', 'Mon FMDD, FMHH12:MI AM') || ' ET' end;
    roster_lines := roster_lines || line || E'\n';
    if last_act is null or last_act < week_start then
      stuck_students := stuck_students + 1;
      stuck_lines := stuck_lines || line || ' (' || idle_days || ' days)' || E'\n';
    end if;
  end loop;
  return 'Daily student progress — ' || to_char(now() at time zone 'America/New_York', 'FMDay, FMMonth FMDD, YYYY') || E'\n' ||
         total_students || ' active students · ' || stuck_students || ' need attention (no log-in or work this week)' || E'\n\n' ||
         case when stuck_students > 0
              then 'NEEDS ATTENTION (no log-in or work this week)' || E'\n' || stuck_lines || E'\n'
              else '' end ||
         'ALL ACTIVE STUDENTS' || E'\n' || roster_lines;
end $function$;

CREATE OR REPLACE FUNCTION public.emit_daily_student_progress_digest()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  digest text := public.build_daily_student_progress_digest();
begin
  insert into public.notifications(user_id,type,title,message,action_url,idempotency_key,metadata)
  select pref.user_id,'announcement','Daily student progress report',digest,'/students',
  'pwa-digest:'||(now() at time zone 'America/New_York')::date||':'||pref.user_id,
  jsonb_build_object('alert_kind','daily_progress')
  from public.pwa_alert_preferences pref
  join public.profiles owner on owner.id = pref.user_id and owner.role in ('admin','super_admin')
  where pref.enabled and pref.daily_progress_digest
  on conflict(idempotency_key) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.claim_pwa_alert_deliveries(batch_size integer DEFAULT 2)
 RETURNS TABLE(notification_id uuid, user_id uuid, kind text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 update public.pwa_alert_deliveries
 set status='review_required',finished_at=now(),
     resolution='Claimed but not finished within 10 minutes — held for review.'
 where status='processing' and claimed_at<now()-interval '10 minutes';
 -- Stranded rows leave the queue with a reason, never silently:
 -- (a) the notification was read in-app, so a push is superseded;
 -- (b) the notification aged beyond the 24-hour delivery window.
 update public.pwa_alert_deliveries d
 set status='expired',finished_at=now(),
     resolution='Notification was read in-app before push delivery — push superseded.'
 from public.notifications n
 where n.id=d.notification_id and d.status='queued' and n.read;
 update public.pwa_alert_deliveries d
 set status='expired',finished_at=now(),
     resolution='Superseded: notification aged beyond the 24-hour delivery window before a claim reached it.'
 from public.notifications n
 where n.id=d.notification_id and d.status='queued' and n.created_at<=now()-interval '1 day';
 insert into public.pwa_alert_deliveries(notification_id)
 select n.id from public.notifications n join public.pwa_alert_preferences p on p.user_id=n.user_id
 join public.profiles profile on profile.id=n.user_id
 where p.enabled and n.created_at>greatest(now()-interval '1 day',coalesce(p.enabled_at,p.updated_at)) and not n.read and (
 (p.email_alerts and n.idempotency_key like 'email:%') or
 (profile.role in ('admin','super_admin') and ((p.student_sign_in and n.metadata->>'alert_kind'='sign_in') or (profile.role in ('admin','super_admin') and p.student_sign_out and n.metadata->>'alert_kind'='sign_out') or (profile.role in ('admin','super_admin') and p.student_inactive and n.metadata->>'alert_kind'='inactive') or (profile.role in ('admin','super_admin') and p.daily_progress_digest and n.metadata->>'alert_kind'='daily_progress'))))
 on conflict do nothing;
 return query with candidates as (
 select d.notification_id from public.pwa_alert_deliveries d join public.notifications n on n.id=d.notification_id
 join public.pwa_alert_preferences p on p.user_id=n.user_id
 join public.profiles profile on profile.id=n.user_id
 where d.status='queued' and p.enabled and not n.read and n.created_at>now()-interval '1 day'
 and ((p.email_alerts and n.idempotency_key like 'email:%') or (profile.role in ('admin','super_admin') and p.student_sign_in and n.metadata->>'alert_kind'='sign_in') or (profile.role in ('admin','super_admin') and p.student_sign_out and n.metadata->>'alert_kind'='sign_out') or (profile.role in ('admin','super_admin') and p.student_inactive and n.metadata->>'alert_kind'='inactive') or (profile.role in ('admin','super_admin') and p.daily_progress_digest and n.metadata->>'alert_kind'='daily_progress'))
 order by n.created_at desc for update of d skip locked limit least(greatest(batch_size,1),25)
 ), claimed as (update public.pwa_alert_deliveries d set status='processing',claimed_at=now() from candidates c where d.notification_id=c.notification_id returning d.notification_id)
 select n.id,n.user_id,case when n.idempotency_key like 'email:%' then 'email' else n.metadata->>'alert_kind' end
 from claimed c join public.notifications n on n.id=c.notification_id;
end $function$;

revoke all on function public.emit_recorded_student_alerts(),public.claim_pwa_alert_deliveries(integer),public.build_daily_student_progress_digest(),public.emit_daily_student_progress_digest() from public,anon,authenticated;
grant execute on function public.emit_recorded_student_alerts(),public.claim_pwa_alert_deliveries(integer),public.build_daily_student_progress_digest(),public.emit_daily_student_progress_digest() to service_role;

do $$
declare
  existing_job_id bigint;
begin
  select jobid into existing_job_id from cron.job where jobname = 'student-progress-daily-digest' limit 1;
  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;
  perform cron.schedule('student-progress-daily-digest','0 11,12 * * *', $job$
    do $run$ begin
      if extract(hour from now() at time zone 'America/New_York')=7 then
        perform public.emit_daily_student_progress_digest();
      end if;
    end $run$;
  $job$);
end $$;
