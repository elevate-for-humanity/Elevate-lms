-- Isolated QA only. Function parity repair for project isdgjcdabhxxozarmxta.
-- Installs production's current definitions (captured verbatim from
-- pg_get_functiondef on cuxzzpsyufcewtmicszk, 2026-12-29) for the three
-- workbook functions QA lacked entirely (absent, not drifted) -- the named
-- remainder of qa-workbook-function-parity-20261228.md section 5 and
-- workbook-failures-20261229.md item F5:
--   private.track_workbook_editor_lesson   md5(prosrc) 32efc8415b0b6791bfba33a7b7fc5f96
--   private.workbook_editor_lesson_state   md5(prosrc) e8d7234c5df8f9ab2e967306b5525ece
--   public.hvac_workbook_attempts          md5(prosrc) 6a92fdb70229e887e03e53794a23b2b5
-- The two private functions install with full body validation on (every
-- table they touch is staged in QA). hvac_workbook_attempts is installed
-- with check_function_bodies locally off for its CREATE only: its DECLARE
-- references public.course_practical_submissions%ROWTYPE, and QA has not
-- staged the HVAC practical-submissions surface (tables
-- course_practical_submissions, course_practical_reviews,
-- learning_action_events, program_instructors and function
-- rpc_private.hvac_case_enrolled are absent from QA). The stored body is
-- production's verbatim -- proven by the md5 verify block below and by
-- pg_get_functiondef read-back -- but the function is not callable in QA
-- until that surface is staged; nothing in QA calls it. Staging those
-- dependencies belongs to that surface's QA stage, not to this file.
-- ACLs are set to production's grant sets: the two private trigger
-- functions are postgres-only in production, and hvac_workbook_attempts is
-- postgres + service_role. A bare CREATE would leave the default PUBLIC
-- execute grant in place -- and in QA's public schema the default
-- privileges also grant anon and authenticated at CREATE -- so the
-- revokes/grants below are part of parity.
-- The production triggers that call the two private functions
-- (public.course_lessons.workbook_editor_lesson_state,
--  public.digital_workbook_sections.track_workbook_editor_lesson,
--  public.digital_workbooks.track_activated_workbook_lessons) are NOT
-- installed by this file: they are outside the function-parity scope and
-- would change QA's lesson-write behavior; they remain with the
-- workbook-editor surface's QA staging.
-- Do not replay into production; production already holds these bodies.
-- Apply after 20261229054839 (qa_workforce_placement_reads).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

CREATE OR REPLACE FUNCTION private.track_workbook_editor_lesson()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'digital_workbooks' then
    update public.course_lessons l set status = 'in_production'
    from public.digital_workbook_sections s
    where s.workbook_id = new.id and s.lesson_id = l.id
      and l.status = 'draft' and l.is_published is false;
  else
    update public.course_lessons l set status = 'in_production'
    where l.id = new.lesson_id and l.status = 'draft' and l.is_published is false
      and exists (select 1 from public.digital_workbooks where id = new.workbook_id and is_active);
  end if;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION private.workbook_editor_lesson_state()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'draft' and new.is_published is false and (
    new.content_json->>'ultimateDraft' = 'true'
    or (tg_op = 'UPDATE' and old.status = 'in_production')
    or exists (
      select 1 from public.digital_workbook_sections s
      join public.digital_workbooks w on w.id = s.workbook_id
      where w.is_active and s.lesson_id = new.id
    )
  ) then
    new.status := 'in_production';
  end if;
  if tg_op <> 'UPDATE' or old.status <> 'in_production' then
    return new;
  end if;
  if new.is_published is not true and new.status <> 'published' then
    return new;
  end if;

  -- A checkbox, a completed rendering or an old browser test cannot release
  -- the row. Match the reviewed lesson, exact media and authenticated test run.
  if new.status is distinct from 'published' or new.is_published is not true
     or new.approved is not true or new.media_quality_status is distinct from 'approved'
     or new.video_status is distinct from 'complete' or nullif(trim(new.video_url),'') is null
     or not exists (
       select 1
       from public.ultimate_course_builds b
       join public.ultimate_lesson_builds l on l.build_id = b.id
       join public.ultimate_learner_test_evidence e on e.lesson_build_id = l.id
       join public.video_jobs j on j.id = new.video_job_id
         and j.lesson_id = new.id and j.course_id = new.course_id
       where b.course_id = new.course_id and b.id::text = new.content_json->>'buildId'
         and b.status not in ('archived','cancelled')
         and b.profile->'ownerPaused' = 'false'::jsonb
         and b.profile->'canonicalLessonIds'->>l.competency_id = new.id::text
         and l.id::text = new.content_json->>'sourceLessonBuildId'
         and l.status = 'built'
         and l.artifacts #>> '{finished_media_qa,mediaQA,pass}' = 'true'
         and l.artifacts #>> '{instructional_qa,instructionalQA,pass}' = 'true'
         and l.artifacts #>> '{narration_qa,narrationQA,pass}' = 'true'
         and l.artifacts #>> '{selective_repair,repair,unresolved}' = '0'
         and l.artifacts #>> '{learner_runthrough,learnerQA,pass}' = 'true'
         and l.artifacts #>> '{learner_runthrough,learnerRuntimeEvidence,evidence,testRunId}' = e.evidence->>'testRunId'
         and nullif(e.signature,'') is not null
         and e.media_sha256 = l.artifacts #>> '{finished_media_qa,mediaQA,inspection,mediaSha256}'
         and e.media_sha256 = new.media_quality_evidence->>'mediaSha256'
         and j.quality_evidence->>'sourceLessonBuildId' = l.id::text
         and j.quality_evidence->>'mediaSha256' = e.media_sha256
         and j.status = 'complete' and j.review_status = 'approved'
         and j.video_url = new.video_url
     ) then
    raise exception 'WORKBOOK_LESSON_RELEASE_EVIDENCE_REQUIRED:%', new.id;
  end if;
  return new;
end
$function$;

SET LOCAL check_function_bodies = off;
CREATE OR REPLACE FUNCTION public.hvac_workbook_attempts(p_actor uuid, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  course CONSTANT uuid := 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
  lesson uuid := (p_data->>'lessonId')::uuid;
  target public.course_practical_submissions%ROWTYPE;
  prior uuid := (p_data->>'previousAttemptId')::uuid;
  new_id uuid;
  decision_value text := p_data->>'decision';
  key_id text;
  chapter integer;
  outcome jsonb;
  observation jsonb := p_data->'observation';
  response jsonb;
  moment timestamptz;
BEGIN
  IF p_actor IS NULL OR p_action IS NULL OR p_action NOT IN ('read','queue','submit','review','preview','can_review') THEN
    RAISE EXCEPTION 'HVAC_REQUEST_INVALID' USING ERRCODE='22023';
  END IF;

  IF p_data ? 'observation' AND (p_action <> 'review' OR decision_value IS DISTINCT FROM 'approved') THEN
    RAISE EXCEPTION 'HVAC_OBSERVATION_UNEXPECTED' USING ERRCODE='22023';
  END IF;

  IF p_action IN ('queue','review','preview','can_review') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
      JOIN public.instructor_assignments a ON a.instructor_id=p.id AND a.course_id=course AND a.active
      JOIN public.instructor_curriculum_licenses lic ON lic.user_id=p.id
      JOIN public.agreement_versions v ON v.agreement_type::text=lic.agreement_type AND v.is_current
        AND v.version=lic.agreement_version AND v.current_version=v.version
        AND v.document_hash=lic.agreement_hash
      JOIN public.license_agreement_acceptances acc ON acc.user_id=p.id AND acc.agreement_type::text=lic.agreement_type
        AND acc.document_version=lic.agreement_version AND acc.id::text=lic.signature_receipt->>'acceptanceId'
      JOIN public.courses assigned ON assigned.id=a.course_id AND assigned.is_active AND assigned.status='published'
      WHERE p.id=p_actor AND p.is_active AND NOT coalesce(p.suspended,false)
        AND (
          (p_action='preview' AND p.role IN ('instructor','program_holder')) OR
          (a.role='instructor' AND (a.program_id IS NULL OR a.program_id=assigned.program_id) AND (
            p.role='instructor' OR (
              -- A holder must independently have an unexpired instructor grant
              -- for this tenant, this program and this teaching assignment.
              p.role='program_holder' AND a.program_id=assigned.program_id AND EXISTS (
                SELECT 1 FROM public.user_roles ur
                JOIN public.roles r ON r.id=ur.role_id AND r.name='instructor'
                JOIN public.programs pr ON pr.id=assigned.program_id AND pr.is_active AND pr.tenant_id=ur.tenant_id
                JOIN public.program_instructors pi ON pi.instructor_id=ur.user_id AND pi.program_id=pr.id
                JOIN public.program_holders h ON h.user_id=ur.user_id AND h.status='active'
                  AND h.mou_signed IS TRUE AND NOT coalesce(h.mou_terminated,false)
                  AND h.suspended_at IS NULL AND h.terminated_at IS NULL
                WHERE ur.user_id=p.id AND ur.tenant_id=p.tenant_id AND ur.role='instructor'
                  AND ur.assigned_at<=now() AND (ur.expires_at IS NULL OR ur.expires_at>now())
              )
            )
          ))
        )
        AND lic.status='active' AND lic.revoked_at IS NULL AND lic.agreement_type='instructor_curriculum_ip'
        AND lic.agreement_version='2.0' AND lic.agreement_hash='d969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926'
    ) THEN RAISE EXCEPTION 'HVAC_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_action IN ('preview','can_review') THEN RETURN 'true'::jsonb; END IF;
  ELSIF NOT rpc_private.hvac_case_enrolled(p_actor,NULL)
     OR public.can_access_lesson(p_actor,lesson) IS NOT TRUE THEN
    RAISE EXCEPTION 'HVAC_LEARNER_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  IF p_action IN ('read','queue') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',s.id,'learnerId',s.learner_id,'lessonId',s.lesson_id,'submittedAt',s.submitted_at,
      'learnerName',CASE WHEN p_action='queue' THEN
        (SELECT nullif(trim(p.full_name),'') FROM public.profiles p WHERE p.id=s.learner_id) END,
      'status',s.status,'answers',s.evidence->0->'answers','review',(
        SELECT jsonb_build_object('decision',r.decision,'comments',r.comments,
          'reviewedAt',r.reviewed_at,'competencyResults',r.competency_results,
          'observation',r.hvac_observation)
        FROM public.course_practical_reviews r WHERE r.submission_id=s.id
      )) ORDER BY s.submitted_at DESC,s.id DESC),'[]'::jsonb) INTO response
    FROM public.course_practical_submissions s
    WHERE s.course_id=course AND s.interaction_id LIKE 'hvac-written:v1:%'
      AND ((p_action='read' AND s.learner_id=p_actor AND s.lesson_id=lesson) OR
        (p_action='queue' AND rpc_private.hvac_case_enrolled(s.learner_id,p_actor) AND
          CASE WHEN p_data->'reviewed'='true'::jsonb THEN
            s.status IN ('approved','rejected','revision_required') AND NOT p_data ? 'submissionId'
          ELSE EXISTS (
          SELECT 1 FROM public.course_practical_submissions pending
          WHERE pending.learner_id=s.learner_id AND pending.lesson_id=s.lesson_id
            AND pending.course_id=course AND pending.status='submitted'
            AND pending.interaction_id LIKE 'hvac-written:v1:%'
            AND (p_data->>'submissionId' IS NULL OR pending.id=(p_data->>'submissionId')::uuid)) END));
    RETURN response;
  END IF;

  IF p_action='review' THEN
    SELECT * INTO target FROM public.course_practical_submissions s
    WHERE s.id=(p_data->>'submissionId')::uuid AND s.course_id=course
      AND s.interaction_id LIKE 'hvac-written:v1:%' AND s.status='submitted'
      AND rpc_private.hvac_case_enrolled(s.learner_id,p_actor) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'HVAC_REVIEW_CONFLICT' USING ERRCODE='40001'; END IF;
    lesson := target.lesson_id;
  END IF;

  SELECT x.num,x.competency INTO chapter,key_id FROM (VALUES
    (8,'5aeceec0-92a6-49d6-9218-cce0ab5c99e6'::uuid,'5aeceec0-92a6-49d6-9218-cce0ab5c99e6'),
    (9,'71f4a5cb-677e-49b2-bec1-a690ab9f20c6','a7585c8d-9432-489e-b1ba-e4bbf286bc83'),
    (10,'42564382-7bf8-424e-8560-68b5b0a7897a','7c257d36-12aa-4f9d-9f93-7791f16fb892'),
    (12,'8be12981-5829-487b-8769-90a8a479d1b0','cc34bef3-70bf-4aad-ae21-06b05616381c')
  ) x(num,id,competency)
  JOIN public.course_lessons l ON l.id=x.id AND l.course_id=course
  WHERE x.id=lesson AND l.is_published AND l.practical_required AND l.requires_verification
    AND l.requires_instructor_signoff IS FALSE
    AND l.content_json#>'{experience,practicalTask,competencyKeys}'=jsonb_build_array(x.competency);
  IF NOT FOUND THEN RAISE EXCEPTION 'HVAC_RUBRIC_CHANGED' USING ERRCODE='40001'; END IF;

  IF p_action='submit' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text || lesson::text,0));
    SELECT * INTO target FROM public.course_practical_submissions s
    WHERE s.learner_id=p_actor AND s.lesson_id=lesson AND s.course_id=course
      AND s.interaction_id LIKE 'hvac-written:v1:%' ORDER BY s.submitted_at DESC,s.id DESC LIMIT 1 FOR UPDATE;
    IF target.id IS DISTINCT FROM prior OR (prior IS NOT NULL AND
      (target.status <> 'revision_required' OR target.evidence->0->'answers'=p_data->'answers')) THEN
      RAISE EXCEPTION 'HVAC_REVISION_CONFLICT' USING ERRCODE='40001';
    END IF;
    IF p_data->'learnerAttestation' IS DISTINCT FROM 'true'::jsonb OR
       jsonb_typeof(p_data->'answers') IS DISTINCT FROM 'object' OR p_data->'answers'='{}'::jsonb THEN
      RAISE EXCEPTION 'HVAC_EVIDENCE_REQUIRED' USING ERRCODE='22023';
    END IF;
    moment:=clock_timestamp();
    INSERT INTO public.course_practical_submissions
      (learner_id,course_id,lesson_id,interaction_id,competency_keys,evidence,learner_attestation,status,submitted_at,updated_at)
    VALUES (p_actor,course,lesson,'hvac-written:v1:'||coalesce(prior::text,'original'),ARRAY[key_id],
      jsonb_build_array(jsonb_build_object('type','text','value','Written HVAC case '||chapter,
        'answers',p_data->'answers','previousAttemptId',prior,'checks',p_data->'checks')),
      true,'submitted',moment,moment) RETURNING id INTO new_id;
    INSERT INTO public.learning_action_events(learner_id,course_id,lesson_id,action,source_type,source_id,payload)
      VALUES(p_actor,course,lesson,'request_expert_review','practical_submission',new_id,jsonb_build_object('competencyKeys',ARRAY[key_id]));
  ELSE
    outcome:=p_data->'competencyResults';
    IF decision_value IS NULL OR decision_value NOT IN ('approved','rejected','revision_required')
       OR length(trim(coalesce(p_data->>'comments',''))) NOT BETWEEN 3 AND 4000
       OR NOT target.learner_attestation OR target.competency_keys IS DISTINCT FROM ARRAY[key_id]
       OR jsonb_typeof(outcome) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'HVAC_REVIEW_INVALID' USING ERRCODE='22023';
    END IF;
    IF decision_value='approved' AND (
      NOT (outcome @> jsonb_build_object('hvac.'||chapter||'.1',true,'hvac.'||chapter||'.2',true,'hvac.'||chapter||'.3',true))
      OR (target.evidence->0->'checks') IS DISTINCT FROM
        CASE chapter WHEN 8 THEN '{"running":true,"stopped":true}'::jsonb
        WHEN 9 THEN '{"vacuum":true}'::jsonb WHEN 10 THEN '{"microns":true}'::jsonb ELSE '{"superheat":true}'::jsonb END
    ) THEN RAISE EXCEPTION 'HVAC_APPROVAL_INVALID' USING ERRCODE='22023'; END IF;
    -- Only the three authored written marks may arrive from the route.
    -- Neither the official competency nor the observation flags are client claims.
    IF (outcome - ARRAY['hvac.'||chapter||'.1','hvac.'||chapter||'.2','hvac.'||chapter||'.3']) <> '{}'::jsonb
       OR EXISTS (SELECT 1 FROM jsonb_each(outcome) WHERE jsonb_typeof(value) <> 'boolean') THEN
      RAISE EXCEPTION 'HVAC_REVIEW_INVALID' USING ERRCODE='22023';
    END IF;
    IF chapter=8 AND decision_value='approved' THEN
      -- The signed, assigned reviewer must separately attest to each observation
      -- and reference the retained checkoff before this lesson key can pass.
      IF jsonb_typeof(observation) IS DISTINCT FROM 'object'
         OR NOT (observation @> '{"classification":true,"measurement":true,"disconnection":true}'::jsonb)
         OR jsonb_typeof(observation->'observedOn') IS DISTINCT FROM 'string'
         OR jsonb_typeof(observation->'reference') IS DISTINCT FROM 'string'
         OR (observation - ARRAY['classification','measurement','disconnection','observedOn','reference']) <> '{}'::jsonb
         OR (observation->>'reference') COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{3,79}$'
         OR (observation->>'observedOn') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        RAISE EXCEPTION 'HVAC_OBSERVATION_INVALID' USING ERRCODE='22023';
      END IF;
      BEGIN
        IF (observation->>'observedOn')::date > (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
          RAISE EXCEPTION 'HVAC_OBSERVATION_INVALID' USING ERRCODE='22023';
        END IF;
      EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
        RAISE EXCEPTION 'HVAC_OBSERVATION_INVALID' USING ERRCODE='22023';
      END;
      outcome:=outcome||jsonb_build_object(
        'hvac.8.observed.classification',true,
        'hvac.8.observed.measurement',true,
        'hvac.8.observed.disconnection',true);
    ELSIF p_data ? 'observation' THEN
      RAISE EXCEPTION 'HVAC_OBSERVATION_UNEXPECTED' USING ERRCODE='22023';
    END IF;
    -- No hours, credentials or unrelated skills are awarded here.
    outcome:=outcome||jsonb_build_object(key_id,decision_value='approved');
    moment:=clock_timestamp();
    INSERT INTO public.course_practical_reviews(submission_id,reviewer_id,decision,competency_results,comments,reviewed_at,hvac_observation)
      VALUES(target.id,p_actor,decision_value,outcome,trim(p_data->>'comments'),moment,observation) RETURNING id INTO new_id;
    UPDATE public.course_practical_submissions SET status=decision_value,updated_at=moment WHERE id=target.id;
    INSERT INTO public.learning_action_events(learner_id,course_id,lesson_id,action,source_type,source_id,payload)
      VALUES(target.learner_id,course,lesson,CASE WHEN decision_value='approved' THEN 'record_mastery' ELSE 'assign_remediation' END,
        'practical_review',new_id,jsonb_build_object('competencyResults',outcome,'reviewerId',p_actor,'evidenceType','written_case'));
  END IF;
  RETURN jsonb_build_object('id',new_id);
END $function$;

REVOKE EXECUTE ON FUNCTION private.track_workbook_editor_lesson() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.workbook_editor_lesson_state() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hvac_workbook_attempts(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_workbook_attempts(uuid, text, jsonb) TO service_role;

DO $verify$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND p.proname = 'track_workbook_editor_lesson')
       IS DISTINCT FROM '32efc8415b0b6791bfba33a7b7fc5f96'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND p.proname = 'workbook_editor_lesson_state')
       IS DISTINCT FROM 'e8d7234c5df8f9ab2e967306b5525ece'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'hvac_workbook_attempts')
       IS DISTINCT FROM '6a92fdb70229e887e03e53794a23b2b5' THEN
    RAISE EXCEPTION 'QA workbook editor/hvac attempts function parity: md5 verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
