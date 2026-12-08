CREATE OR REPLACE FUNCTION rpc_private.rollup_video_watch_evidence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e record;
BEGIN
IF NOT EXISTS (SELECT 1 FROM public.course_lessons l WHERE l.id=NEW.lesson_id AND l.course_id=NEW.course_id) THEN RETURN NEW; END IF;
SELECT x.id,x.program_id,x.tenant_id INTO e FROM (
SELECT pe.id,pe.program_id,pe.tenant_id,count(*) OVER () AS matches FROM public.program_enrollments pe JOIN public.profiles p ON p.id=NEW.user_id AND p.tenant_id=pe.tenant_id WHERE (pe.user_id=NEW.user_id OR pe.student_id=NEW.user_id) AND (pe.user_id IS NULL OR pe.user_id=NEW.user_id) AND (pe.student_id IS NULL OR pe.student_id=NEW.user_id) AND pe.status IN ('active','enrolled','in_progress','completed','confirmed') AND (pe.course_id=NEW.course_id OR EXISTS(SELECT 1 FROM public.program_courses pc WHERE pc.program_id=pe.program_id AND pc.course_id=NEW.course_id) OR EXISTS(SELECT 1 FROM public.courses c WHERE c.id=NEW.course_id AND c.program_id=pe.program_id))
) x WHERE x.matches=1;
IF NOT FOUND THEN RETURN NEW; END IF;
INSERT INTO public.lesson_progress(user_id,lesson_id,course_id,enrollment_id,tenant_id,program_id,completed,completed_at,progress_percent,progress_seconds,last_watched)
VALUES(NEW.user_id,NEW.lesson_id,NEW.course_id,e.id,e.tenant_id,e.program_id,false,NULL,LEAST(99,GREATEST(0,NEW.progress_percent)),GREATEST(0,NEW.last_position_seconds),NEW.updated_at)
ON CONFLICT(user_id,lesson_id) DO UPDATE SET progress_percent=GREATEST(COALESCE(public.lesson_progress.progress_percent,0),EXCLUDED.progress_percent),progress_seconds=GREATEST(COALESCE(public.lesson_progress.progress_seconds,0),EXCLUDED.progress_seconds),last_watched=GREATEST(public.lesson_progress.last_watched,EXCLUDED.last_watched) WHERE public.lesson_progress.course_id=EXCLUDED.course_id AND public.lesson_progress.tenant_id=EXCLUDED.tenant_id AND public.lesson_progress.enrollment_id=EXCLUDED.enrollment_id AND public.lesson_progress.completed IS NOT TRUE AND public.lesson_progress.completed_at IS NULL;
RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rpc_private.rollup_video_watch_evidence() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS trg_rollup_video_progress ON public.learner_video_progress;
CREATE TRIGGER trg_rollup_video_progress AFTER INSERT OR UPDATE OF progress_percent,last_position_seconds,completed,completed_at ON public.learner_video_progress FOR EACH ROW EXECUTE FUNCTION rpc_private.rollup_video_watch_evidence();
UPDATE public.learner_video_progress SET progress_percent=progress_percent;