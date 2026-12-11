-- Installing this RPC does not enqueue work. Only the reviewed two-job
-- invocation can unlock the retained caption inspection on this build.
-- The ordinary completion function grants a fresh budget by zeroing the
-- successor. For this one handoff preserve both the five prior claims and
-- the one authorized additional claim, without replacing that shared RPC.
CREATE OR REPLACE FUNCTION public.guard_icbp_capstone_admission_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE receipt jsonb:=jsonb_build_object(
 'media','9a7a6ab9-5223-4d96-9293-68300f089f78','quality','477a6207-8833-4c72-8bc0-d8a45caf3701',
 'mediaGeneration',127,'qualityGeneration',30,
 'imageSha','f6a5e5dbe82b39b1038c27bb4a2805a9952d9163',
 'imageDigest','sha256:945c612d6ea7f1f55a9a9a5f28cabb07cc98679ab64babf8636ccac65a6fcdf5');
BEGIN
 -- Legacy global and single-job recovery treats a zero-row write as a lost
 -- compare-and-swap. Retain the failed row and continue unrelated work.
 IF auth.role() IS DISTINCT FROM 'service_role' OR NEW.id IS DISTINCT FROM OLD.id
   OR NEW.build_id IS DISTINCT FROM '88b2275e-ab36-4aad-b696-c5ebe491fd4e'::uuid
   OR OLD.build_id IS DISTINCT FROM NEW.build_id OR OLD.monitor ? 'icbpCapstoneResumeV1'
   OR NOT coalesce(NEW.monitor->'icbpCapstoneResumeV1' @> receipt,false)
   OR (OLD.id='9a7a6ab9-5223-4d96-9293-68300f089f78'::uuid
       AND (OLD.execution_generation,OLD.attempts,OLD.max_attempts) IS DISTINCT FROM (126::bigint,6,6))
   OR (OLD.id='477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid
       AND (OLD.execution_generation,OLD.attempts,OLD.max_attempts) IS DISTINCT FROM (29::bigint,5,5))
   OR NEW.attempts IS DISTINCT FROM OLD.attempts OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts+1
   OR NEW.execution_generation IS DISTINCT FROM OLD.execution_generation+1
   OR NEW.payload IS DISTINCT FROM OLD.payload
 THEN RETURN NULL; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_icbp_capstone_admission_v1() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_icbp_capstone_admission_v1 ON public.ultimate_build_jobs;
CREATE TRIGGER guard_icbp_capstone_admission_v1 BEFORE UPDATE OF status ON public.ultimate_build_jobs
 FOR EACH ROW WHEN (OLD.id IN ('9a7a6ab9-5223-4d96-9293-68300f089f78'::uuid,'477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid)
   AND OLD.status='failed' AND NEW.status='queued')
 EXECUTE FUNCTION public.guard_icbp_capstone_admission_v1();

CREATE OR REPLACE FUNCTION public.guard_icbp_capstone_handoff_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF OLD.id<>'477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid
    OR OLD.execution_generation<>30 OR OLD.status<>'queued'
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_ATTEMPT_RESET_FORBIDDEN'; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role'
    OR OLD.attempts<>5 OR OLD.max_attempts<>6 OR NEW.max_attempts<>6
    OR NEW.monitor#>>'{lastUpstreamCompletion,producerJobId}' IS DISTINCT FROM '9a7a6ab9-5223-4d96-9293-68300f089f78'
    OR NEW.monitor#>>'{lastUpstreamCompletion,producerGeneration}' IS DISTINCT FROM '128'
    OR NEW.monitor#>>'{lastUpstreamCompletion,previousAttempts}' IS DISTINCT FROM '5'
    OR NOT EXISTS (SELECT 1 FROM public.ultimate_build_jobs
      WHERE id='9a7a6ab9-5223-4d96-9293-68300f089f78' AND status='completed'
        AND execution_generation=128 AND attempts=7 AND build_id=OLD.build_id)
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_PRODUCER_RECEIPT_REQUIRED'; END IF;
 IF NEW.status='queued' AND NEW.attempts=0 AND NEW.execution_generation=30 THEN
   NEW.attempts:=OLD.attempts;
 ELSIF NEW.status<>'running' OR NEW.attempts<>6 OR NEW.execution_generation<>31 THEN
   RAISE EXCEPTION 'ICBP_CAPSTONE_HANDOFF_MISMATCH';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_icbp_capstone_handoff_v1() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_icbp_capstone_handoff_v1 ON public.ultimate_build_jobs;
CREATE TRIGGER guard_icbp_capstone_handoff_v1 BEFORE UPDATE OF attempts ON public.ultimate_build_jobs
 FOR EACH ROW WHEN (OLD.id IN ('9a7a6ab9-5223-4d96-9293-68300f089f78'::uuid,'477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid)
   AND OLD.monitor ? 'icbpCapstoneResumeV1' AND NEW.attempts IS DISTINCT FROM OLD.attempts
   AND (NEW.attempts<OLD.attempts OR
     (OLD.id='477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid AND OLD.execution_generation=30 AND OLD.status='queued')))
 EXECUTE FUNCTION public.guard_icbp_capstone_handoff_v1();

CREATE OR REPLACE FUNCTION public.resume_icbp_capstone_pair_v1(
 p_course uuid,p_build uuid,p_media uuid,p_quality uuid,p_image_sha text,p_image_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
 b public.ultimate_course_builds%ROWTYPE;
 pool public.ultimate_autopilot_pools%ROWTYPE;
 m public.ultimate_build_jobs%ROWTYPE;
 q public.ultimate_build_jobs%ROWTYPE;
 lesson public.ultimate_lesson_builds%ROWTYPE;
 runtime public.ultimate_autopilot_runtime%ROWTYPE;
 receipt jsonb; changes integer; stamp timestamptz:=clock_timestamp();
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ULTIMATE_FENCE_SERVICE_ROLE_REQUIRED'; END IF;
 IF p_course IS DISTINCT FROM '5a72b6d1-6a05-4294-832b-0a836ac4a74d'::uuid
    OR p_build IS DISTINCT FROM '88b2275e-ab36-4aad-b696-c5ebe491fd4e'::uuid
    OR p_media IS DISTINCT FROM '9a7a6ab9-5223-4d96-9293-68300f089f78'::uuid
    OR p_quality IS DISTINCT FROM '477a6207-8833-4c72-8bc0-d8a45caf3701'::uuid
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_SCOPE_MISMATCH'; END IF;

 -- Fingerprint the reviewed completion ABI. Never provision a retry against a
 -- changed successor reset, an absent attempt guard, or stale role images.
 IF public.ultimate_autopilot_ready() IS DISTINCT FROM true OR
    (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(
     'public.complete_ultimate_lesson_autopilot(uuid,text,bigint)')) IS DISTINCT FROM '4f2aadfebac13ef0950ea7340e215e54'
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
     WHERE t.tgrelid='public.ultimate_build_jobs'::regclass AND t.tgname='guard_icbp_capstone_handoff_v1'
     AND t.tgenabled IN ('O','A') AND t.tgfoid='public.guard_icbp_capstone_handoff_v1()'::regprocedure
     AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=""']
     AND md5(p.prosrc)='c8b237b48854f09d9e0005789047fcac'
     AND md5(replace(pg_catalog.pg_get_triggerdef(t.oid,true),'public.',''))='91d63847cc4a70ff3ecbfac7e2c78aee')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
     WHERE t.tgrelid='public.ultimate_build_jobs'::regclass AND t.tgname='guard_icbp_capstone_admission_v1'
     AND t.tgenabled IN ('O','A') AND t.tgfoid='public.guard_icbp_capstone_admission_v1()'::regprocedure
     AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=""']
     AND md5(p.prosrc)='62161eed481fc8d955a1ed6feb8d6379'
     AND md5(replace(pg_catalog.pg_get_triggerdef(t.oid,true),'public.',''))='140668ff6b4c676ca7a1d0dad02c5468')
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_ABI_MISMATCH'; END IF;
 SELECT * INTO STRICT runtime FROM public.ultimate_autopilot_runtime WHERE singleton FOR SHARE NOWAIT;
 IF runtime.image_sha IS DISTINCT FROM p_image_sha OR runtime.image_digest IS DISTINCT FROM p_image_digest
    OR p_image_sha IS DISTINCT FROM 'f6a5e5dbe82b39b1038c27bb4a2805a9952d9163'
    OR p_image_digest IS DISTINCT FROM 'sha256:945c612d6ea7f1f55a9a9a5f28cabb07cc98679ab64babf8636ccac65a6fcdf5'
    OR jsonb_array_length(runtime.roles) IS DISTINCT FROM 3
    OR EXISTS (SELECT FROM unnest(ARRAY['instruction','media','quality']) r
      WHERE NOT runtime.roles @> jsonb_build_array(jsonb_build_object('role',r,'name','elevate-course-'||r,
       'image','us-central1-docker.pkg.dev/elegant-racer-299721/elevate/ultimate-worker@'||p_image_digest)))
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_RUNTIME_MISMATCH'; END IF;

 -- Lock the build (including new job foreign keys) and existing roles. Refuse
 -- contention instead of reading an old generation or waiting out a lease.
 -- Receipt source IDs are not unique. A short NOWAIT share lock also excludes
 -- insertion of a new competing repair between the check and pair admission.
 LOCK TABLE public.paris_code_repairs IN SHARE MODE NOWAIT;
 SELECT * INTO STRICT b FROM public.ultimate_course_builds WHERE id=p_build AND course_id=p_course FOR UPDATE NOWAIT;
 SELECT * INTO STRICT pool FROM public.ultimate_autopilot_pools WHERE id='f8760de0-03bc-49d0-a12b-301398c0e2ff'
   AND build_id=p_build FOR SHARE NOWAIT;
 PERFORM 1 FROM public.ultimate_build_jobs WHERE build_id=p_build ORDER BY id FOR UPDATE NOWAIT;
 SELECT * INTO STRICT m FROM public.ultimate_build_jobs WHERE id=p_media AND build_id=p_build;
 SELECT * INTO STRICT q FROM public.ultimate_build_jobs WHERE id=p_quality AND build_id=p_build;
 receipt:=jsonb_build_object('media',p_media,'quality',p_quality,'mediaGeneration',127,'qualityGeneration',30,
   'imageSha',p_image_sha,'imageDigest',p_image_digest);
 IF m.monitor->'icbpCapstoneResumeV1' @> receipt AND q.monitor->'icbpCapstoneResumeV1' @> receipt THEN
   RETURN receipt||'{"status":"already_admitted"}'::jsonb;
 END IF;
 IF b.status<>'blocked' OR b.profile->'ownerPaused' IS DISTINCT FROM 'false'::jsonb
   OR pool.state<>'active' OR (b.profile-'ownerPaused') IS DISTINCT FROM (pool.profile-'ownerPaused')
   OR md5(pool.profile::text)<>'492248e5e2b3e8b766b30295aef7618a'
   OR pool.profile#>>'{canonicalLessonIds,icbp-capstone}' IS DISTINCT FROM '4ab180c3-12d4-4357-af0e-9d21c9912259'
   OR NOT EXISTS (SELECT FROM public.ultimate_build_jobs WHERE id=pool.coordinator_job_id AND build_id=p_build
      AND job_type='course_build' AND status='queued' AND lease_owner IS NULL AND lease_expires_at IS NULL
      AND external_execution_id IS NULL)
   OR EXISTS (SELECT FROM public.ultimate_build_jobs WHERE build_id=p_build AND id<>pool.coordinator_job_id
      AND status IN ('running','queued'))
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_BUILD_CHANGED'; END IF;
 PERFORM 1 FROM public.course_lessons l JOIN public.courses c ON c.id=l.course_id
   WHERE c.id=p_course AND c.status<>'archived' AND l.id='4ab180c3-12d4-4357-af0e-9d21c9912259'
     AND l.status='published' AND l.is_published AND l.video_url IS NULL FOR SHARE OF l,c NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'ICBP_CAPSTONE_PUBLICATION_CHANGED'; END IF;

 IF (m.execution_generation,m.attempts,m.max_attempts) IS DISTINCT FROM (126::bigint,6,6)
   OR (q.execution_generation,q.attempts,q.max_attempts) IS DISTINCT FROM (29::bigint,5,5)
   OR m.last_error IS DISTINCT FROM 'ULTIMATE_AUTOPILOT_STAGE_NOT_COMPLETE:synchronization' OR q.last_error IS NOT NULL
   OR q.payload#>>'{autopilot,prerequisiteJobId}' IS DISTINCT FROM p_media::text
   OR m.monitor#>>'{lastRepairDeployment,imageSha}' IS DISTINCT FROM '2178cccdb0935d459888ab5a8e2b410dab9e7586'
   OR q.monitor#>>'{lastRepairDeployment,imageSha}' IS DISTINCT FROM '83ab4e87df0d9cb5217031fbab445a5b0ddc57ad'
   OR m.monitor->>'repairId' IS DISTINCT FROM '97846a95-9c16-471b-9665-4190229d03e3'
   OR q.monitor->>'repairId' IS DISTINCT FROM '0cde0d50-66f2-4287-87f4-3767d1e5eefe'
   OR EXISTS (SELECT FROM public.ultimate_build_jobs j WHERE j.id IN (p_media,p_quality) AND (
     j.status<>'failed' OR j.lease_owner IS NOT NULL OR j.lease_expires_at IS NOT NULL
     OR j.external_execution_id IS NOT NULL OR j.pending_dependency_resume IS NOT NULL
     OR j.monitor->'enabled' IS DISTINCT FROM 'true'::jsonb OR j.monitor ? 'icbpCapstoneResumeV1'
     OR coalesce(j.monitor#>>'{lastRepairDeployment,imageDigest}','') !~ '^sha256:[a-f0-9]{64}$'
     OR j.monitor#>>'{lastRepairDeployment,imageDigest}'=p_image_digest
     OR j.job_type IS DISTINCT FROM 'lesson_autopilot:icbp-capstone:'||CASE WHEN j.id=p_media THEN 'media' ELSE 'quality' END
     OR j.payload#>>'{autopilot,role}' IS DISTINCT FROM CASE WHEN j.id=p_media THEN 'media' ELSE 'quality' END
     OR j.payload#>>'{autopilot,version}' IS DISTINCT FROM 'three-role-v1'
     OR j.payload#>>'{autopilot,poolId}' IS DISTINCT FROM pool.id::text
     OR j.payload#>>'{autopilot,competencyId}' IS DISTINCT FROM 'icbp-capstone'))
   OR public.ultimate_autopilot_job_ready(p_media) IS DISTINCT FROM true
   OR public.ultimate_autopilot_job_ready(p_quality) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_PAIR_CHANGED'; END IF;
 -- Blocked PARIS records remain blocked. This is a verified checkpoint
 -- continuation, never a new repair run or an assertion PARIS deployed code.
 PERFORM 1 FROM public.paris_code_repairs WHERE source_job_id IN (p_media,p_quality) FOR SHARE NOWAIT;
 IF (SELECT count(*) FROM public.paris_code_repairs r JOIN public.ultimate_build_jobs j
       ON j.id=r.source_job_id AND j.monitor->>'repairId'=r.id::text
       WHERE j.id IN (p_media,p_quality) AND r.status='blocked')<>2
   OR EXISTS (SELECT FROM public.paris_code_repairs WHERE source_job_id IN (p_media,p_quality)
       AND status NOT IN ('blocked','verified'))
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_REPAIR_OWNERSHIP_CHANGED'; END IF;

 SELECT * INTO STRICT lesson FROM public.ultimate_lesson_builds WHERE build_id=p_build
   AND competency_id='icbp-capstone' FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.ultimate_lesson_steps WHERE lesson_build_id=lesson.id FOR SHARE NOWAIT;
 IF lesson.id<>'035899ef-098d-468a-8b7b-fb8c3c5f1cf5' OR lesson.status<>'running' OR lesson.findings<>'[]'::jsonb
   OR md5((lesson.artifacts->'__repairState')::text) IS DISTINCT FROM 'ebb076d141909ee7c495afb9e7c0a7af'
   OR md5((lesson.artifacts->'synchronization')::text) IS DISTINCT FROM 'd327f61e4e201d3cac6f4871a7d1aa9e'
   OR NOT lesson.artifacts @> '{"__repairState":{"status":"diagnosed","directive":{"version":"verified-repair-v1",
      "target":"finished_media_qa","failedStep":"finished_media_qa","previousTarget":"synchronization"}},
      "synchronization":{"contractEvidence":{"passed":true,"version":"ultimate-lesson-2026-10-29.1"}}}'::jsonb
   OR (SELECT count(*) FROM public.ultimate_lesson_steps s WHERE s.lesson_build_id=lesson.id
     AND s.step IN ('standards_lock','learning_objectives','prerequisites','teaching_sequence','instructor_script',
      'storyboard','visual_assignment','scene_construction','natural_narration','active_teaching',
      'mistakes_and_corrections','assessment_alignment','lesson_film_render')
     AND s.state='passed' AND s.artifacts @> '{"contractEvidence":{"passed":true,"version":"ultimate-lesson-2026-10-29.1"}}')<>13
   OR NOT EXISTS (SELECT FROM public.ultimate_lesson_steps r JOIN public.ultimate_lesson_steps qa USING(lesson_build_id)
      JOIN public.ultimate_lesson_steps s USING(lesson_build_id) WHERE r.lesson_build_id=lesson.id
      AND r.step='lesson_film_render' AND r.artifacts#>>'{render,layoutVersion}'='4'
      AND qa.step='finished_media_qa' AND qa.state='failed' AND s.step='synchronization' AND s.state='failed'
      AND (lesson.artifacts#>>'{synchronization,contractEvidence,checkedAt}')::timestamptz<=r.completed_at
      AND r.completed_at<=qa.completed_at AND qa.completed_at<=s.completed_at
      AND jsonb_path_query_array(qa.findings,'$[*] ? (@.severity == "error")') =
       '[{"step":"finished_media_qa","severity":"error","code":"Media quality gate failed","message":"Media quality gate failed: captions do not cover rendered narration"}]'::jsonb
      AND jsonb_path_query_array(s.findings,'$[*] ? (@.severity == "error")') =
       '[{"step":"synchronization","severity":"error","code":"REPAIR_PRODUCER_UNCHANGED","message":"REPAIR_PRODUCER_UNCHANGED:synchronization"}]'::jsonb)
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_CHECKPOINT_CHANGED'; END IF;

 -- No attempts are reset. Readiness still requires real producer completion.
 UPDATE public.ultimate_build_jobs j SET status='queued',available_at=stamp,updated_at=stamp,
   max_attempts=j.max_attempts+1,execution_generation=j.execution_generation+1,last_error=NULL,
   monitor=j.monitor||jsonb_build_object('state',CASE WHEN j.id=p_media THEN 'awaiting_assignment' ELSE 'prerequisite_wait' END,
    'lastRepairDeployment',jsonb_build_object('imageSha',p_image_sha,'imageDigest',p_image_digest,'at',stamp,'previousError',j.last_error),
    'icbpCapstoneResumeV1',receipt||jsonb_build_object('at',stamp,'previousDeployment',j.monitor->'lastRepairDeployment',
     'previousGeneration',j.execution_generation,'previousError',j.last_error,'previousAttempts',j.attempts,'previousLimit',j.max_attempts))
 WHERE j.id IN (p_media,p_quality) AND j.status='failed' AND j.attempts=j.max_attempts AND j.max_attempts<10;
 GET DIAGNOSTICS changes=ROW_COUNT;
 IF changes<>2 OR (SELECT count(*) FROM public.ultimate_build_jobs j WHERE j.id IN (p_media,p_quality)
    AND j.status='queued' AND j.max_attempts=j.attempts+1 AND j.monitor->'icbpCapstoneResumeV1' @> receipt
    AND (j.id,j.execution_generation,j.attempts) IN ((p_media,127,6),(p_quality,30,5)))<>2
    OR public.ultimate_autopilot_job_ready(p_media) IS DISTINCT FROM true
    OR public.ultimate_autopilot_job_ready(p_quality) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'ICBP_CAPSTONE_ATOMIC_ADMISSION_FAILED'; END IF;
 RETURN receipt||'{"status":"admitted"}'::jsonb;
END $$;
REVOKE ALL ON FUNCTION public.resume_icbp_capstone_pair_v1(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resume_icbp_capstone_pair_v1(uuid,uuid,uuid,uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
