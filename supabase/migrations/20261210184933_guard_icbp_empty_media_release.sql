-- Two already-published, approved Intuit lessons have no media. Never demote
-- either to draft or replace its authored instruction with generated content.
-- A fenced attachment saves a pending receipt only. The same quality worker
-- must still cross the ordinary single-lesson release gate under the owner.
-- Installing this migration grants no attempt and publishes no data.
CREATE OR REPLACE FUNCTION rpc_private.icbp_empty_media_bridge(
 p_job uuid, p_worker text, p_generation bigint, p_canonical uuid,
 p_source uuid, p_artifacts jsonb, p_actor uuid, p_prepared jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='3s' AS $bridge$
DECLARE
 j public.ultimate_build_jobs%ROWTYPE;
 b public.ultimate_course_builds%ROWTYPE;
 l public.ultimate_lesson_builds%ROWTYPE;
 c public.course_lessons%ROWTYPE;
 after_write public.course_lessons%ROWTYPE;
 pin record;
 film jsonb := p_artifacts#>'{lesson_film_render,render}';
 inspection jsonb := p_artifacts#>'{finished_media_qa,mediaQA,inspection}';
 evidence jsonb;
 receipt jsonb;
 pending jsonb;
 playback text;
 content_next jsonb;
 media_id uuid;
 reviewed_at timestamptz;
 owner_id uuid;
 stage boolean := p_actor IS NULL AND p_prepared IS NULL;
 contract constant text := 'ultimate-lesson-2026-10-29.1';
 allowed_fields constant text[] := ARRAY['video_url','video_status','video_job_id','media_origin',
   'media_quality_status','media_quality_evidence','media_verified_at','content_json','updated_at'];
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_generation IS NULL OR nullif(p_worker,'') IS NULL
    OR (p_actor IS NULL)<>(p_prepared IS NULL) THEN
   RAISE EXCEPTION 'ICBP_MEDIA_SERVICE_FENCE_REQUIRED' USING ERRCODE='42501';
 END IF;
 SELECT * INTO pin FROM (VALUES
  ('icbp-3-4','86f427af-3cb1-4668-b0c1-07b077a03201','67c569e2-8018-476f-9799-449149d17e78',
   '66ef0de2-64b3-4f1d-8784-0956b7ef521b',
   'bf97d2cb1582b7b82a6535c9e95431eb1487b50d0078dd8a94a8dcc0d692ccaa',
   '6066cbf06cf52bb5efdf978bc763e73947e2484edfdb9a2d3c863dc6f4070ac1',
   'f8c0d250ff91dd8d9beb6658148ecc9e809e969f9603a1965b960175437238a4',
   '7cf113b677e911d1f31c1322416b213c7a91117cbb02a65fc85eb92c3e83d014'),
  ('icbp-capstone','477a6207-8833-4c72-8bc0-d8a45caf3701','035899ef-098d-468a-8b7b-fb8c3c5f1cf5',
   '4ab180c3-12d4-4357-af0e-9d21c9912259',
   '088968c4a44b7498499e3e79cb87aed2f99de369b8deadd15b5768e374f70d75',
   '7e4373afd7629119f10c6cc1a5ef83ff45f31e559286e5bdcd21d570983e5896',
   'e471a89a3a930065e9cb3bb6493041d791b570d6d5d9458ba70cf03665c2410e',
   '92b5cd132fbff811689512cb9380232e02eb820bfff6dfe546bf8917afbcd84a')
 ) AS x(slug,job_id,lesson_build_id,lesson_id,lesson_sha,render_sha,script_sha,narration_sha)
 WHERE x.job_id=p_job::text AND x.lesson_build_id=p_source::text AND x.lesson_id=p_canonical::text;
 IF NOT FOUND THEN RAISE EXCEPTION 'ICBP_MEDIA_IDENTITY_CHANGED'; END IF;

 SELECT * INTO STRICT j FROM public.ultimate_build_jobs WHERE id=p_job FOR UPDATE;
 IF j.build_id IS DISTINCT FROM '88b2275e-ab36-4aad-b696-c5ebe491fd4e'::uuid
    OR j.status IS DISTINCT FROM 'running' OR j.lease_owner IS DISTINCT FROM p_worker
    OR j.execution_generation IS DISTINCT FROM p_generation
    OR j.lease_expires_at IS NULL OR j.lease_expires_at<=clock_timestamp()
    OR j.job_type IS DISTINCT FROM 'lesson_autopilot:'||pin.slug||':quality'
    OR j.payload#>>'{autopilot,role}' IS DISTINCT FROM 'quality'
    OR j.payload#>>'{autopilot,competencyId}' IS DISTINCT FROM pin.slug
    OR j.payload#>>'{autopilot,version}' IS DISTINCT FROM 'three-role-v1'
    OR j.payload#>>'{autopilot,poolId}' IS DISTINCT FROM 'f8760de0-03bc-49d0-a12b-301398c0e2ff'
    OR jsonb_typeof(j.monitor) IS DISTINCT FROM 'object' OR j.monitor ? 'icbpAttachedMediaV1' THEN
  RAISE EXCEPTION 'ICBP_MEDIA_QUALITY_FENCE_REQUIRED';
 END IF;
 PERFORM public.ultimate_assert_autopilot_scope(p_job,p_source,pin.slug,true);
 SELECT * INTO STRICT b FROM public.ultimate_course_builds WHERE id=j.build_id FOR SHARE;
 IF b.course_id IS DISTINCT FROM '5a72b6d1-6a05-4294-832b-0a836ac4a74d'::uuid
    OR b.status IN ('archived','cancelled') OR b.status IS NULL
    OR b.profile->'canonicalLessonIds'->>pin.slug IS DISTINCT FROM p_canonical::text
    OR b.profile->>'ownerPaused' IS DISTINCT FROM 'false'
    OR b.profile->>'publicationPolicy' IS DISTINCT FROM 'automatic-quality-verified'
    OR b.profile->>'lessonPresentation' IS DISTINCT FROM 'approved-premium-v1'
    OR b.profile->>'publishCompletedLessons' IS DISTINCT FROM 'true'
    OR b.profile ? 'existingLessonSourceRecovery' THEN
  RAISE EXCEPTION 'ICBP_MEDIA_POLICY_CHANGED';
 END IF;
 SELECT course.created_by INTO owner_id FROM public.courses course
  JOIN public.profiles owner_profile ON owner_profile.id=course.created_by
  WHERE course.id=b.course_id AND course.status='published' AND course.is_active AND course.review_status='draft'
   AND owner_profile.role='admin' AND owner_profile.is_active IS TRUE
   AND NOT coalesce(owner_profile.suspended,false) AND course.created_by::text=b.profile->>'mediaAcquisitionOwnerId'
  FOR SHARE OF course,owner_profile;
 IF NOT FOUND OR (NOT stage AND p_actor IS DISTINCT FROM owner_id) THEN
  RAISE EXCEPTION 'ICBP_MEDIA_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
 SELECT * INTO STRICT l FROM public.ultimate_lesson_builds WHERE id=p_source FOR UPDATE;
 SELECT * INTO STRICT c FROM public.course_lessons WHERE id=p_canonical FOR UPDATE;
 IF l.build_id IS DISTINCT FROM b.id OR l.competency_id IS DISTINCT FROM pin.slug
    OR l.status IS DISTINCT FROM 'built' OR p_artifacts IS NULL OR l.artifacts IS DISTINCT FROM p_artifacts
    OR encode(sha256(convert_to(film::text,'UTF8')),'hex') IS DISTINCT FROM pin.render_sha
    OR encode(sha256(convert_to((p_artifacts#>'{instructor_script,script}')::text,'UTF8')),'hex') IS DISTINCT FROM pin.script_sha
    OR encode(sha256(convert_to((p_artifacts#>'{natural_narration,narration}')::text,'UTF8')),'hex') IS DISTINCT FROM pin.narration_sha THEN
  RAISE EXCEPTION 'ICBP_MEDIA_SOURCE_CHANGED';
 END IF;
 IF c.course_id IS DISTINCT FROM b.course_id OR c.slug IS DISTINCT FROM pin.slug
    OR c.content_json->>'competencyId' IS DISTINCT FROM pin.slug
    OR c.status IS DISTINCT FROM 'published' OR c.is_published IS NOT TRUE OR c.approved IS NOT TRUE
    OR c.video_status IS DISTINCT FROM 'pending' OR c.video_url IS NOT NULL
    OR c.video_job_id IS NOT NULL OR c.media_asset_id IS NOT NULL OR c.media_verified_at IS NOT NULL
    OR c.media_origin IS DISTINCT FROM 'none' OR c.media_quality_status IS DISTINCT FROM 'unverified'
    OR c.media_quality_evidence IS DISTINCT FROM '{}'::jsonb OR c.content_json ?| ARRAY['film','mediaAttachment']
    OR NOT EXISTS(SELECT 1 FROM public.course_modules m WHERE m.id=c.module_id AND m.course_id=c.course_id)
    OR EXISTS(SELECT 1 FROM public.video_jobs v WHERE v.lesson_id=c.id AND v.asset_kind='lesson' AND v.asset_key IS NULL)
    OR encode(sha256(convert_to((to_jsonb(c)-ARRAY['created_at','updated_at','version','published_at',
      'last_generated_at','video_generated_at','media_verified_at'])::text,'UTF8')),'hex') IS DISTINCT FROM pin.lesson_sha THEN
  RAISE EXCEPTION 'ICBP_EMPTY_MEDIA_TARGET_CHANGED';
 END IF;
 PERFORM rpc_private.ultimate_authored_preservation(to_jsonb(c),b.profile,l.competency_id,p_artifacts,
   p_prepared#>'{row,content_json,experience}');

 -- A render, a retry, or a contract summary alone is never release evidence.
 PERFORM 1 FROM public.ultimate_lesson_steps WHERE lesson_build_id=p_source FOR SHARE;
 IF (SELECT count(DISTINCT s.step) FROM public.ultimate_lesson_steps s WHERE s.lesson_build_id=p_source
      AND s.step IN ('standards_lock','learning_objectives','prerequisites','teaching_sequence','instructor_script',
       'storyboard','visual_assignment','scene_construction','natural_narration','synchronization','active_teaching',
       'mistakes_and_corrections','assessment_alignment','lesson_film_render','finished_media_qa','instructional_qa',
       'narration_qa','learner_runthrough','selective_repair','credential_release')
      AND s.state='passed' AND s.artifacts=p_artifacts->s.step::text
      AND s.artifacts#>>'{contractEvidence,version}'=contract
      AND s.artifacts#>'{contractEvidence,passed}'='true'::jsonb)<>20
    OR film->'success' IS DISTINCT FROM 'true'::jsonb
    OR nullif(film->>'videoUrl','') IS NULL OR nullif(film->>'transcriptUrl','') IS NULL
    OR nullif(film->>'captionsUrl','') IS NULL
    OR p_artifacts#>'{finished_media_qa,mediaQA,pass}' IS DISTINCT FROM 'true'::jsonb
    OR inspection->>'gateVersion' IS DISTINCT FROM 'media-quality-v9'
    OR inspection#>'{approvedPresentationInspection,pass}' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(inspection->>'mediaSha256','') !~ '^[0-9a-f]{64}$'
    OR p_artifacts#>>'{narration_qa,narrationQA,mediaSha256}' IS DISTINCT FROM inspection->>'mediaSha256'
    OR p_artifacts#>>'{narration_qa,narrationQA,source}' IS DISTINCT FROM 'delivered-mp4'
    OR p_artifacts#>'{narration_qa,narrationQA,pass}' IS DISTINCT FROM 'true'::jsonb
    OR p_artifacts#>'{instructional_qa,instructionalQA,pass}' IS DISTINCT FROM 'true'::jsonb
    OR p_artifacts#>'{learner_runthrough,learnerQA,pass}' IS DISTINCT FROM 'true'::jsonb
    OR nullif(p_artifacts#>>'{learner_runthrough,learnerRuntimeEvidence,evidence,testRunId}','') IS NULL
    OR p_artifacts#>>'{selective_repair,repair,unresolved}' IS DISTINCT FROM '0'
    OR p_artifacts#>'{credential_release,release,blocked}' IS DISTINCT FROM 'false'::jsonb
    OR p_artifacts#>'{credential_release,release,traceability,pass}' IS DISTINCT FROM 'true'::jsonb
    OR p_artifacts#>'{credential_release,release,accessibility,pass}' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'ICBP_MEDIA_ACCEPTED_CHECKPOINTS_REQUIRED';
 END IF;
 playback := '/api/courses/'||b.course_id||'/lessons/'||c.id||'/playback';
 receipt := jsonb_build_object('lessonId',c.id,'sourceLessonBuildId',l.id,'jobId',j.id,
    'workerId',p_worker,'generation',p_generation,'videoUrl',playback,'publicationPending',true,
    'preservedPublished',false,'ownerId',owner_id,'mediaSha256',inspection->>'mediaSha256',
    'artifactSha256',encode(sha256(convert_to(p_artifacts::text,'UTF8')),'hex'));
 IF stage THEN
   UPDATE public.ultimate_build_jobs SET monitor=monitor||jsonb_build_object('icbpPendingMediaV1',receipt)
     WHERE id=j.id AND lease_expires_at>clock_timestamp()
     RETURNING monitor->'icbpPendingMediaV1' INTO pending;
   IF NOT FOUND OR pending IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'ICBP_MEDIA_STAGE_FAILED'; END IF;
   RETURN pending;
 END IF;
 evidence := inspection||jsonb_build_object('ultimateBuildId',b.id,'sourceLessonBuildId',l.id,'contractVersion',contract);
 IF j.monitor->'icbpPendingMediaV1' IS DISTINCT FROM receipt
    OR p_prepared->>'canonicalLessonId' IS DISTINCT FROM c.id::text
    OR p_prepared->>'competencyId' IS DISTINCT FROM l.competency_id
    OR p_prepared->>'sourceLessonBuildId' IS DISTINCT FROM l.id::text
    OR p_prepared#>>'{row,video_url}' IS DISTINCT FROM film->>'videoUrl'
    OR p_prepared#>>'{media,video_url}' IS DISTINCT FROM film->>'videoUrl'
    OR p_prepared#>>'{media,reviewed_by}' IS DISTINCT FROM p_actor::text
    OR p_prepared#>>'{media,review_status}' IS DISTINCT FROM 'approved'
    OR p_prepared#>'{media,quality_evidence}' IS DISTINCT FROM evidence THEN
  RAISE EXCEPTION 'ICBP_MEDIA_APPROVED_RECEIPT_REQUIRED';
 END IF;

 -- Only the verified film and its audit metadata may change. Build the
 -- projection from the locked artifacts; never apply the generated row.
 reviewed_at := clock_timestamp();
 INSERT INTO public.video_jobs(course_id,lesson_id,lesson_title,asset_kind,asset_key,status,provider,video_url,
   script,scene_data,duration_seconds,scene_count,completed_at,review_status,reviewed_by,reviewed_at,review_notes,quality_evidence)
 VALUES (b.course_id,c.id,c.title,'lesson',NULL,'complete',film->>'provider',film->>'videoUrl',
   p_artifacts#>>'{instructor_script,script,script}',film->'sceneData',ceil((film->>'duration')::numeric)::integer,
   jsonb_array_length(film#>'{sceneData,scenes}'),reviewed_at,'approved',p_actor,reviewed_at,
   'Owner-authorized, verified Ultimate lesson film. Existing published instruction preserved.',evidence)
 RETURNING id INTO media_id;
 content_next := c.content_json||jsonb_build_object(
   'film',jsonb_build_object('videoUrl',film->>'videoUrl','playbackUrl',playback,
    'captionsUrl',film->>'captionsUrl','transcriptUrl',film->>'transcriptUrl'),
   'mediaAttachment',jsonb_build_object('sourceLessonBuildId',l.id,'buildId',b.id,
     'mediaJobId',media_id,'publicationPending',false,'publishedAt',reviewed_at));
 UPDATE public.course_lessons SET video_status='complete',video_url=film->>'videoUrl',
   video_job_id=media_id,media_origin='generated',media_quality_status='approved',
   media_quality_evidence=evidence,media_verified_at=reviewed_at,content_json=content_next,updated_at=reviewed_at
  WHERE id=c.id AND video_url IS NULL AND video_job_id IS NULL;
 SELECT * INTO STRICT after_write FROM public.course_lessons WHERE id=c.id;
 IF (to_jsonb(after_write)-allowed_fields) IS DISTINCT FROM (to_jsonb(c)-allowed_fields)
   OR after_write.content_json IS DISTINCT FROM content_next
   OR after_write.video_url IS DISTINCT FROM film->>'videoUrl' OR after_write.video_status IS DISTINCT FROM 'complete'
   OR after_write.media_origin IS DISTINCT FROM 'generated' OR after_write.media_quality_status IS DISTINCT FROM 'approved'
   OR after_write.media_verified_at IS NULL OR after_write.video_job_id IS DISTINCT FROM media_id
   OR after_write.media_quality_evidence IS DISTINCT FROM evidence
   OR NOT EXISTS(SELECT 1 FROM public.video_jobs v WHERE v.id=media_id AND v.course_id=b.course_id
     AND v.lesson_id=c.id AND v.status='complete' AND v.video_url=after_write.video_url
     AND v.review_status='approved' AND v.reviewed_by=p_actor AND v.quality_evidence=evidence) THEN
  RAISE EXCEPTION 'ICBP_MEDIA_READBACK_FAILED';
 END IF;
 UPDATE public.ultimate_build_jobs SET monitor=(monitor-'icbpPendingMediaV1')||jsonb_build_object(
  'icbpAttachedMediaV1',receipt||jsonb_build_object('publicationPending',false,'mediaJobId',media_id))
  WHERE id=j.id AND status='running' AND lease_owner=p_worker AND execution_generation=p_generation
    AND monitor->'icbpPendingMediaV1'=receipt AND lease_expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'ULTIMATE_JOB_LEASE_LOST'; END IF;
 RETURN jsonb_build_object('scope','lesson','lessonIds',jsonb_build_array(c.id),
   'committedAt',reviewed_at,'mediaJobId',media_id,'preservedExisting',false);
END $bridge$;
REVOKE ALL ON FUNCTION rpc_private.icbp_empty_media_bridge(uuid,text,bigint,uuid,uuid,jsonb,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rpc_private.icbp_empty_media_bridge(uuid,text,bigint,uuid,uuid,jsonb,uuid,jsonb) TO service_role;

-- Splice only into the two verified deployed definitions. Preserve all other
-- paths, function identities, argument defaults, privileges and security modes.
DO $migration$
DECLARE
 anchor1 constant text := $anchor1$  IF nullif(c.video_url,'') IS NULL THEN RAISE EXCEPTION 'ULTIMATE_ATTACHMENT_PUBLISHED_MEDIA_MISSING'; END IF;$anchor1$;
 add1 constant text := $add1$  IF c.video_url IS NULL AND b.id='88b2275e-ab36-4aad-b696-c5ebe491fd4e'
    AND p_job IN ('86f427af-3cb1-4668-b0c1-07b077a03201','477a6207-8833-4c72-8bc0-d8a45caf3701') THEN
   RETURN rpc_private.icbp_empty_media_bridge(p_job,p_worker,p_generation,c.id,l.id,p_artifacts,NULL,NULL);
  END IF;
$add1$;
 anchor2 constant text := $anchor2$      IF v_lesson.video_status IS DISTINCT FROM 'complete' OR coalesce(v_lesson.video_url,'')='' THEN$anchor2$;
 add2 constant text := $add2$      IF v_lesson.video_url IS NULL AND v_build_id='88b2275e-ab36-4aad-b696-c5ebe491fd4e'
        AND p_fence IS NOT NULL AND v_job.id IN ('86f427af-3cb1-4668-b0c1-07b077a03201','477a6207-8833-4c72-8bc0-d8a45caf3701') THEN
        RETURN rpc_private.icbp_empty_media_bridge(v_job.id,v_job.lease_owner,v_job.execution_generation,
          v_lesson.id,(v_source->>'sourceLessonBuildId')::uuid,v_artifacts,p_actor,v_prepared);
      END IF;
$add2$;
 target record;
 original text;
 definition text;
BEGIN
 FOR target IN SELECT * FROM (VALUES
   ('public.ultimate_attach_lesson_media(uuid,jsonb,uuid,text,bigint)',true,
     '14ee8454da80cccf308fa5e4c7895895','6e9e3dac4ec59a7c9c08f2c192fc1dde',anchor1,add1),
   ('public.commit_ultimate_publication_core(jsonb,jsonb,uuid,uuid,jsonb)',false,
     'b188f74c4dd4a957fc1ffe22f2d2e005','647902b56fb7b272932b1f95e185e03a',anchor2,add2)
 ) AS t(signature,definer,old_digest,new_digest,anchor,addition) LOOP
   SELECT p.prosrc,pg_catalog.pg_get_functiondef(p.oid) INTO STRICT original,definition
   FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(target.signature)
     AND p.prosecdef=target.definer AND p.proconfig @> ARRAY['search_path=""']
     AND has_function_privilege('service_role',p.oid,'execute')
     AND NOT has_function_privilege('authenticated',p.oid,'execute')
     AND NOT has_function_privilege('anon',p.oid,'execute');
   IF md5(original)=target.old_digest AND strpos(original,target.anchor)>0
      AND length(original)-length(replace(original,target.anchor,''))=length(target.anchor) THEN
     EXECUTE replace(definition,target.anchor,target.addition||target.anchor);
   ELSIF md5(original)<>target.new_digest THEN
     RAISE EXCEPTION 'ICBP_MEDIA_INSTALLED_FUNCTION_CHANGED: %',target.signature;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(target.signature)
      AND p.prosecdef=target.definer AND md5(p.prosrc)=target.new_digest) THEN
     RAISE EXCEPTION 'ICBP_MEDIA_INSTALLATION_FAILED: %',target.signature;
   END IF;
 END LOOP;
END $migration$;
