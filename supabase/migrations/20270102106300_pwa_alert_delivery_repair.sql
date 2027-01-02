-- PWA alert delivery repair (Elizabeth, Dec 24 2026 — "fix the machinery
-- underneath; see why it's not running and make it run").
--
-- Root causes found in production (Dec 24 census):
--  1. emit_recorded_student_alerts() only looked back 15 minutes. The
--     notification-queue worker's schedule delivery is sparse (GitHub
--     schedule collapse under account load), so any sign-in older than
--     15 minutes at the next worker run was lost FOREVER — e.g. a real
--     student sign-in on Dec 23 17:58 UTC produced no alert. The emit
--     window is now 24 hours; idempotency keys are unchanged, so no
--     duplicate alerts are created, and a missed window self-heals on
--     the next run instead of being lost.
--  2. claim_pwa_alert_deliveries() claimed oldest-first in batches of
--     at most 4 while 283 delivery rows sat 'queued' — most of them for
--     notifications already older than the function's own 24-hour
--     claim window, i.e. stranded forever with no terminal state and
--     no reason recorded. The claim now takes NEWEST first (fresh
--     alerts are never starved behind the backlog), the batch cap is
--     raised to 25, and stranded rows are moved to a terminal
--     'expired' state WITH a recorded reason instead of sitting
--     silently queued.
--  3. pwa_alert_deliveries had no place to record WHY a delivery ended
--     in a non-delivered state. A `resolution` column now carries the
--     reason on every terminal row, backfilled for the existing
--     skipped / review_required backlog.

alter table public.pwa_alert_deliveries
  add column if not exists resolution text;

-- The status CHECK constraint predates the 'expired' terminal state.
alter table public.pwa_alert_deliveries
  drop constraint if exists pwa_alert_deliveries_status_check;
alter table public.pwa_alert_deliveries
  add constraint pwa_alert_deliveries_status_check
  check (status in ('queued','processing','accepted','skipped','review_required','expired'));

update public.pwa_alert_deliveries
set resolution = 'No eligible app-scoped device was available when this alert was claimed.'
where status = 'skipped' and resolution is null;

update public.pwa_alert_deliveries
set resolution = 'Push send failed or its outcome was uncertain — held for review, not resent.'
where status = 'review_required' and resolution is null;

create or replace function public.emit_recorded_student_alerts() returns void language plpgsql security definer set search_path='' as $$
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
end $$;

create or replace function public.claim_pwa_alert_deliveries(batch_size integer default 2)
returns table(notification_id uuid,user_id uuid,kind text) language plpgsql security definer set search_path='' as $$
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
end $$;

revoke all on function public.emit_recorded_student_alerts(),public.claim_pwa_alert_deliveries(integer) from public,anon,authenticated;
grant execute on function public.emit_recorded_student_alerts(),public.claim_pwa_alert_deliveries(integer) to service_role;
