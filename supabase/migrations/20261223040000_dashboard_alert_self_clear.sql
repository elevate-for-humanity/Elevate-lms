-- Dashboard alerts: retract every alert whose condition has resolved.
--
-- Follow-up to 20261223030000 (PR #3464), same Elizabeth order
-- (2026-12-23: "no stale alerts on no one's dashboards"). #3464 stopped
-- the generator from firing resume/career tasks at finished students and
-- self-clears date-kind alerts for enrollments with a recorded
-- completion. The platform-wide sweep that followed found the remaining
-- ways a delivered alert goes stale with no retraction path:
--   1. missing_resume / career_not_started alerts delivered BEFORE #3464
--      (or between now and its deploy) to students who have since
--      completed — the generator stops firing new ones but never
--      retracts the delivered stock.
--   2. Date-kind alerts superseded by the enrollment's current state:
--      a due_30 whose window has since narrowed to due_14, or a
--      missing_actual_date sitting on an enrollment that is active
--      again — the stored kind no longer matches the recomputed kind.
--   3. missing_certification alerts where an approved credential upload
--      has since landed, and resume/career alerts where the resume or
--      Career Services profile has since been created.
--   4. Training-countdown reminders ("X has N days remaining") whose
--      training end date has passed — the countdown is over.
--   5. Weekly theory-progress verdicts superseded by a newer verdict
--      for the same enrollment and recipient (78 unread had piled up
--      across 5 enrollments; only the newest is current).
-- This migration adds a daily retraction pass covering all five. It
-- only marks notifications read — the same end state as #3464's
-- self-clear — and it never touches an alert whose condition still
-- holds (a genuinely missing certification, an in-training student's
-- missing resume, a current due window, an overdue completion).
-- The 2026-12-23 sweep cleared the existing stock by hand (audit_logs
-- action 'stale_alert_cleared'); this function keeps it from regrowing.
create or replace function public.retract_stale_dashboard_alerts(p_today date default (now() at time zone 'America/New_York')::date)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $fn$
declare
  retracted integer := 0;
  n integer := 0;
begin
  -- 1-3. Student-completion alert family: retract when the condition
  -- that produced the alert no longer holds for the enrollment today.
  with eval as (
    select n.id, n.metadata->>'alert_kind' as kind,
      e.status, e.revoked_at,
      exists(select 1 from public.student_credential_uploads c
             where c.user_id = coalesce(e.user_id, e.student_id)
               and c.program_id = e.program_id
               and c.verification_status = 'approved') as has_approved_cert,
      (exists(select 1 from public.resumes r where r.user_id = coalesce(e.user_id, e.student_id))
       or exists(select 1 from public.documents d
                 where d.user_id = coalesce(e.user_id, e.student_id)
                   and d.metadata->>'original_type' = 'resume')) as has_resume,
      exists(select 1 from public.resume_profiles rp
             where rp.user_id = coalesce(e.user_id, e.student_id)) as has_career,
      case
        when e.id is null then null
        when e.completion_date is not null or e.completed_at is not null then null
        when e.status in ('completed','graduated') then 'missing_actual_date'
        when coalesce(e.expected_end_date, e.training_end_date) is null then 'missing_expected_date'
        when coalesce(e.expected_end_date, e.training_end_date) < p_today then 'overdue'
        when coalesce(e.expected_end_date, e.training_end_date) = p_today then 'due_today'
        when coalesce(e.expected_end_date, e.training_end_date) <= p_today + 7 then 'due_7'
        when coalesce(e.expected_end_date, e.training_end_date) <= p_today + 14 then 'due_14'
        when coalesce(e.expected_end_date, e.training_end_date) <= p_today + 30 then 'due_30'
        else null
      end as kind_now
    from public.notifications n
    left join public.program_enrollments e
      on n.metadata->>'enrollment_id' ~ '^[0-9a-fA-F-]{36}$'
     and e.id = (n.metadata->>'enrollment_id')::uuid
    where n.read = false
      and n.metadata->>'alert_kind' in ('missing_expected_date','overdue','due_today','due_7','due_14','due_30',
                                         'missing_actual_date','missing_certification','missing_resume','career_not_started')
  )
  update public.notifications u set read = true, read_at = now()
  from eval s
  where u.id = s.id
    and (
      s.revoked_at is not null
      or (s.kind in ('missing_expected_date','overdue','due_today','due_7','due_14','due_30','missing_actual_date')
          and s.kind_now is distinct from s.kind)
      or (s.kind = 'missing_certification' and s.has_approved_cert)
      or (s.kind = 'missing_resume' and (s.has_resume or s.status in ('completed','graduated')))
      or (s.kind = 'career_not_started' and (s.has_career or s.status in ('completed','graduated')))
    );
  get diagnostics n = row_count;
  retracted := retracted + n;

  -- 4. Countdown reminders whose training end date has passed.
  update public.notifications u set read = true, read_at = now()
  where u.read = false
    and u.type = 'reminder'
    and u.metadata ? 'days_remaining'
    and u.metadata->>'training_end_date' ~ '^\d{4}-\d{2}-\d{2}$'
    and (u.metadata->>'training_end_date')::date < p_today;
  get diagnostics n = row_count;
  retracted := retracted + n;

  -- 5. Theory-progress verdicts superseded by a newer verdict for the
  -- same enrollment and recipient.
  update public.notifications u set read = true, read_at = now()
  where u.read = false
    and u.metadata->>'kind' = 'theory_progress'
    and exists (
      select 1 from public.notifications m
      where m.metadata->>'kind' = 'theory_progress'
        and m.metadata->>'enrollment_id' = u.metadata->>'enrollment_id'
        and m.user_id = u.user_id
        and m.created_at > u.created_at
    );
  get diagnostics n = row_count;
  retracted := retracted + n;

  return retracted;
end $fn$;
revoke all on function public.retract_stale_dashboard_alerts(date) from public,anon,authenticated;
grant execute on function public.retract_stale_dashboard_alerts(date) to service_role;

-- Run daily, twenty minutes after the completion-alert publisher, so
-- anything the publisher (or the countdown / theory writers) delivered
-- against a condition that has already resolved is retracted the
-- same day.
select cron.schedule('dashboard-alert-self-clear','20 13 * * *','select public.retract_stale_dashboard_alerts();');
insert into public.audit_logs(action,actor_type,target_type,target_id,metadata)
select 'dashboard_alert_self_clear_configured','automation','cron.job',jobid::text,
jsonb_build_object('schedule',schedule,'timezone','UTC','calendar_timezone','America/New_York','delivery','in_app','idempotent',true)
from cron.job where jobname='dashboard-alert-self-clear'
and not exists(select 1 from public.audit_logs where action='dashboard_alert_self_clear_configured' and target_id=cron.job.jobid::text);
