-- Trigger: sync program_enrollments.progress_percent on every lesson_progress completion write.
--
-- Motivation: progress_percent is only updated by recordStepCompletion (the engine's
-- lesson-complete path). Quiz submit, course-complete, and submission-approval all write
-- to lesson_progress directly, bypassing the engine and leaving progress_percent stale.
-- This trigger closes all three gaps at the DB level so no application path can miss it.
--
-- Fires: AFTER INSERT OR UPDATE OF completed ON lesson_progress, FOR EACH ROW.
-- Guard: only acts when completed transitions false→true (or is inserted as true).
-- Lookup order: course_id direct match first, then program_id via courses table.

CREATE OR REPLACE FUNCTION public.sync_enrollment_progress_on_lesson_complete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_enrollment record;
  v_total int;
  v_done int;
  v_pct numeric(5,2);
begin
  if new.course_id is null or new.user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.completed is not distinct from old.completed then
    return new;
  end if;
  for v_enrollment in
    select distinct pe.id, pe.program_id, pe.course_id
    from public.program_enrollments pe
    where (pe.user_id = new.user_id or pe.student_id = new.user_id)
      and (
        pe.course_id = new.course_id
        or exists (
          select 1 from public.program_courses pc
          where pc.program_id = pe.program_id and pc.course_id = new.course_id and coalesce(pc.is_required, true) = true
        )
        or exists (
          select 1 from public.courses c where c.id = new.course_id and c.program_id = pe.program_id
        )
      )
  loop
    with required_courses as (
      select pc.course_id from public.program_courses pc
      where pc.program_id = v_enrollment.program_id and coalesce(pc.is_required, true) = true
      union
      select coalesce(v_enrollment.course_id, new.course_id)
      where not exists (
        select 1 from public.program_courses pc2
        where pc2.program_id = v_enrollment.program_id and coalesce(pc2.is_required, true) = true
      )
    ), required_lessons as (
      select cl.id from public.course_lessons cl
      join required_courses rc on rc.course_id = cl.course_id
      where cl.is_required = true and cl.is_published = true
    )
    select count(*) into v_total from required_lessons;
    with required_courses as (
      select pc.course_id from public.program_courses pc
      where pc.program_id = v_enrollment.program_id and coalesce(pc.is_required, true) = true
      union
      select coalesce(v_enrollment.course_id, new.course_id)
      where not exists (
        select 1 from public.program_courses pc2
        where pc2.program_id = v_enrollment.program_id and coalesce(pc2.is_required, true) = true
      )
    ), required_lessons as (
      select cl.id from public.course_lessons cl
      join required_courses rc on rc.course_id = cl.course_id
      where cl.is_required = true and cl.is_published = true
    )
    select count(distinct lp.lesson_id) into v_done
    from public.lesson_progress lp
    join required_lessons rl on rl.id = lp.lesson_id
    where lp.user_id = new.user_id and lp.completed = true;
    v_pct := case when v_total > 0 then round((v_done::numeric / v_total) * 100, 2) else 0 end;
    update public.program_enrollments set progress_percent = v_pct, updated_at = now() where id = v_enrollment.id;
  end loop;
  return new;
end;
$function$;

-- Drop and recreate so re-runs are idempotent.
DROP TRIGGER IF EXISTS trg_sync_enrollment_progress ON public.lesson_progress;

DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_sync_enrollment_progress' AND tgrelid = 'public.lesson_progress'::regclass AND NOT tgisinternal) THEN
CREATE TRIGGER trg_sync_enrollment_progress
  AFTER INSERT OR UPDATE OF completed
  ON public.lesson_progress
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_enrollment_progress_on_lesson_complete();
END IF; END $dedup_guard$;
