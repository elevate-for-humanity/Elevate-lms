CREATE OR REPLACE FUNCTION rpc_private.theory_access_status(p_user uuid, p_course uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 flexible boolean;
 s public.apprenticeship_theory_schedules%rowtype;
 v_enforced boolean;
 local_now timestamp;
 next_open timestamptz;
 used integer;
 maximum integer;
 reason text;
 week_end date;
begin
 if auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_user then raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501'; end if;
 select cp.enforce_theory_schedule into v_enforced from public.course_pacing_plans cp where cp.course_id=p_course and cp.enabled;
 select * into s from public.apprenticeship_theory_schedules where user_id=p_user and course_id=p_course and active order by updated_at desc,id limit 1;
 -- schedule_inheritance_v1: apprenticeship schedules are enforced independently of optional weekly release plans.
 if s.id is null then
  if exists(select 1 from public.program_enrollments e join public.courses c on c.program_id=e.program_id where coalesce(e.user_id,e.student_id)=p_user and e.program_slug like '%apprentice%' and e.revoked_at is null and e.status in ('active','enrolled','in_progress','confirmed') and (e.course_id=p_course or c.id=p_course)) then
   return jsonb_build_object('allowed',false,'enforced',true,'scheduled',false,'reason','SCHEDULE_REQUIRED');
  end if;
  return jsonb_build_object('allowed',true,'enforced',false,'scheduled',false);
 end if;
 if s.program_slug like '%apprentice%' then v_enforced:=true; end if;
 -- Study blocks are reminders for these apprenticeships. Keep enrollment,
 -- start date, credited time, and shop clock checks independent of the blocks.
 flexible := coalesce(s.program_slug in (
   'barber-apprenticeship', 'cosmetology-apprenticeship',
   'esthetician-apprenticeship', 'nail-technician-apprenticeship'
 ), false);
 local_now:=p_now at time zone s.timezone;
 if flexible then
   -- Match getTimeclockWeekEnding and the Sunday-to-Saturday session ledger.
   week_end := local_now::date + (6 - extract(dow from local_now)::integer);
 else
   week_end := date_trunc('week',local_now)::date + 6;
 end if;
 select coalesce(sum(active_seconds),0)::integer into used from public.theory_activity_sessions where user_id=p_user and week_ending=week_end;
 maximum:=least(s.weekly_max_minutes,600)*60;
 if flexible then
   if local_now::date < s.starts_on then
     next_open := s.starts_on::timestamp at time zone s.timezone;
   elsif used >= maximum then
     next_open := (week_end + 1)::timestamp at time zone s.timezone;
   end if;
 else
   select min((d::date+s.start_time) at time zone s.timezone) into next_open from generate_series(local_now::date::timestamp,local_now::date::timestamp+interval '7 days',interval '1 day') d
   where extract(isodow from d)::smallint=any(s.days_of_week) and ((d::date+s.start_time) at time zone s.timezone)>p_now;
 end if;
 -- assigned_study_window_applies_automatically
 if local_now::date<s.starts_on then reason:='THEORY_NOT_STARTED';
 elsif used>=maximum then reason:='WEEKLY_THEORY_LIMIT_REACHED';
 elsif not flexible and not rpc_private.theory_window_contains(s.days_of_week,s.start_time,s.end_time,s.timezone,p_now) then reason:='OUTSIDE_THEORY_WINDOW';
 elsif rpc_private.has_active_ojl_session(p_user,p_now) then reason:='OJL_OVERLAP';
 end if;
 return jsonb_build_object('allowed',not coalesce(v_enforced,false) or reason is null,'enforced',coalesce(v_enforced,false),'scheduled',true,
 'flexibleStudy',flexible,'reason',reason,'nextOpensAt',next_open,'weeklyActiveSeconds',used,'weeklyTargetMinutes',s.weekly_target_minutes,'weeklyMaxMinutes',least(s.weekly_max_minutes,600),
 'timezone',s.timezone,'daysOfWeek',s.days_of_week,'startTime',s.start_time,'endTime',s.end_time,'dueDay','Sunday','dueTime','23:59');
end $function$;
