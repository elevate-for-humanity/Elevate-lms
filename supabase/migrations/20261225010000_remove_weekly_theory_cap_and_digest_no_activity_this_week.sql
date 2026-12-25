-- 20261225010000 — Owner orders, Dec 24, 2026 (Elizabeth):
-- 1) The 10-hours-a-week theory cap is REMOVED entirely ("let them do it as
--    they want to"). This reverses the standing rule kept on Dec 23, 2026.
--    Theory schedule windows also no longer gate access: schedules remain as
--    study reminders/targets only. No weekly maximum remains anywhere in the
--    theory path (this function, the heartbeat credit, or the session route —
--    the route change ships in code with this migration).
--    The OJL-overlap integrity rule (theory and shop clock cannot run at the
--    same time) is NOT a cap and stays, enforced in the heartbeat and route.
-- 2) The daily student progress digest's NEEDS ATTENTION section now lists
--    every active student with no log-in and no completed work in the current
--    week (Sunday-start, America/New_York — the platform's session-ledger
--    week), each with their last-activity date, replacing the 3+ idle-days cut.

-- ---------------------------------------------------------------------------
-- 1a) theory_access_status: always allowed, no weekly maximum, no window gate
-- ---------------------------------------------------------------------------
create or replace function rpc_private.theory_access_status(p_user uuid, p_course uuid, p_now timestamp with time zone default now())
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  s public.apprenticeship_theory_schedules%rowtype;
  flexible boolean;
  local_now timestamp;
  used integer;
  week_end date;
begin
  if auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_user then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  select * into s
    from public.apprenticeship_theory_schedules
   where user_id = p_user and course_id = p_course and active
   order by updated_at desc, id
   limit 1;
  if s.id is null then
    -- No study schedule: theory is open. (Before the Dec 24, 2026 owner
    -- order this branch blocked access until a schedule existed; schedules
    -- are reminders, not gates.)
    return jsonb_build_object('allowed', true, 'enforced', false, 'scheduled', false);
  end if;
  flexible := coalesce(s.program_slug in (
    'barber-apprenticeship', 'cosmetology-apprenticeship',
    'esthetician-apprenticeship', 'nail-technician-apprenticeship'
  ), false);
  local_now := p_now at time zone s.timezone;
  if flexible then
    week_end := local_now::date + (6 - extract(dow from local_now)::integer);
  else
    week_end := date_trunc('week', local_now)::date + 6;
  end if;
  select coalesce(sum(active_seconds), 0)::integer into used
    from public.theory_activity_sessions
   where user_id = p_user and week_ending = week_end;
  return jsonb_build_object(
    'allowed', true,
    'enforced', false,
    'scheduled', true,
    'flexibleStudy', flexible,
    'reason', null,
    'nextOpensAt', null,
    'weeklyActiveSeconds', used,
    'weeklyTargetMinutes', s.weekly_target_minutes,
    'weeklyMaxMinutes', null,
    'timezone', s.timezone,
    'daysOfWeek', s.days_of_week,
    'startTime', s.start_time,
    'endTime', s.end_time,
    'dueDay', 'Sunday',
    'dueTime', '23:59'
  );
end $function$;

-- ---------------------------------------------------------------------------
-- 1b) record_theory_activity_heartbeat: credit is never capped by the week
-- ---------------------------------------------------------------------------
create or replace function public.record_theory_activity_heartbeat(p_session_id uuid, p_user_id uuid)
 returns table(session_id uuid, credited_seconds integer, weekly_active_seconds integer, session_status text, block_reason text)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_session public.theory_activity_sessions%rowtype;
  v_elapsed integer;
  v_weekly integer;
  v_credit integer;
  v_has_open_ojl boolean;
  v_window jsonb;
begin
  select * into v_session
  from public.theory_activity_sessions
  where id = p_session_id and user_id = p_user_id
  for update;

  if not found then raise exception 'Theory session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' then
    return query select v_session.id, 0,
      coalesce((select sum(s.active_seconds)::integer from public.theory_activity_sessions s where s.user_id = p_user_id and s.week_ending = v_session.week_ending), 0),
      v_session.status, v_session.last_block_reason;
    return;
  end if;

  select rpc_private.has_active_ojl_session(p_user_id, now()) into v_has_open_ojl;

  if v_has_open_ojl then
    update public.theory_activity_sessions
    set status = 'blocked', ended_at = now(), last_block_reason = 'Clock out of OJL before earning theory time', updated_at = now()
    where id = v_session.id;
    return query select v_session.id, 0,
      coalesce((select sum(s.active_seconds)::integer from public.theory_activity_sessions s where s.user_id = p_user_id and s.week_ending = v_session.week_ending), 0),
      'blocked'::text, 'Clock out of OJL before earning theory time'::text;
    return;
  end if;

  v_window := rpc_private.theory_access_status(p_user_id, v_session.course_id, now());
  if not coalesce((v_window ->> 'allowed')::boolean, false) then
    update public.theory_activity_sessions set status = 'blocked', ended_at = now(), last_block_reason = 'Scheduled theory access is closed', updated_at = now() where id = v_session.id;
    return query select v_session.id, 0, coalesce((v_window ->> 'weeklyActiveSeconds')::integer, 0), 'blocked'::text, 'Scheduled theory access is closed'::text;
    return;
  end if;

  -- Per-heartbeat elapsed sanity clamp (75s) stays; the weekly ceiling is
  -- gone (owner order, Dec 24, 2026): every active second is credited.
  v_elapsed := least(greatest(floor(extract(epoch from (now() - v_session.last_heartbeat_at)))::integer, 0), 75);
  v_credit := v_elapsed;

  select coalesce(sum(s.active_seconds), 0)::integer into v_weekly
  from public.theory_activity_sessions s
  where s.user_id = p_user_id and s.week_ending = v_session.week_ending;

  update public.theory_activity_sessions
  set active_seconds = active_seconds + v_credit,
      last_heartbeat_at = now(),
      last_block_reason = null,
      updated_at = now()
  where id = v_session.id;

  return query select v_session.id, v_credit, v_weekly + v_credit, 'active'::text, null::text;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 2) Daily digest: NEEDS ATTENTION = no log-in and no work this week
-- ---------------------------------------------------------------------------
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
