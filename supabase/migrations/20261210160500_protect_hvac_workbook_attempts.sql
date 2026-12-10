-- Preserve the existing lesson gate and evidence tables. Each correction is a
-- new row chained to the last reviewed attempt, never an upsert of the original.
-- Browser roles cannot use a different interaction ID to bypass the case rubric.
DROP POLICY IF EXISTS hvac_case_insert ON public.course_practical_submissions;
CREATE POLICY hvac_case_insert ON public.course_practical_submissions AS RESTRICTIVE
FOR INSERT TO authenticated, anon WITH CHECK (
  interaction_id NOT LIKE 'hvac-written:%' AND lesson_id NOT IN (
    '5aeceec0-92a6-49d6-9218-cce0ab5c99e6','71f4a5cb-677e-49b2-bec1-a690ab9f20c6',
    '42564382-7bf8-424e-8560-68b5b0a7897a','8be12981-5829-487b-8769-90a8a479d1b0'));
DROP POLICY IF EXISTS hvac_case_update ON public.course_practical_submissions;
CREATE POLICY hvac_case_update ON public.course_practical_submissions AS RESTRICTIVE
FOR UPDATE TO authenticated, anon USING (
  interaction_id NOT LIKE 'hvac-written:%' AND lesson_id NOT IN (
    '5aeceec0-92a6-49d6-9218-cce0ab5c99e6','71f4a5cb-677e-49b2-bec1-a690ab9f20c6',
    '42564382-7bf8-424e-8560-68b5b0a7897a','8be12981-5829-487b-8769-90a8a479d1b0'));
DROP POLICY IF EXISTS hvac_case_read ON public.course_practical_submissions;
CREATE POLICY hvac_case_read ON public.course_practical_submissions AS RESTRICTIVE
FOR SELECT TO authenticated, anon USING (
  interaction_id NOT LIKE 'hvac-written:%' OR learner_id = (SELECT auth.uid()));

-- Chapter 8's signed observation stays distinct from the written evidence.
-- The reviewer_id is the observer. No identifiers are accepted in the record.
-- Prior reviews and all other exercises keep a NULL observation.
ALTER TABLE public.course_practical_reviews ADD COLUMN IF NOT EXISTS hvac_observation jsonb;
REVOKE INSERT(hvac_observation),UPDATE(hvac_observation)
  ON public.course_practical_reviews FROM PUBLIC, anon, authenticated;

-- Preserve the October server-only review grant boundary, even when a broad
-- default grant was installed between that migration and this one.
REVOKE INSERT, UPDATE, DELETE ON public.course_practical_reviews FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON public.course_practical_submissions FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS hvac_case_review_insert ON public.course_practical_reviews;
CREATE POLICY hvac_case_review_insert ON public.course_practical_reviews AS RESTRICTIVE
FOR INSERT TO authenticated, anon WITH CHECK (EXISTS (
  SELECT 1 FROM public.course_practical_submissions s
  WHERE s.id=submission_id AND s.interaction_id NOT LIKE 'hvac-written:%'
    AND s.lesson_id NOT IN ('5aeceec0-92a6-49d6-9218-cce0ab5c99e6','71f4a5cb-677e-49b2-bec1-a690ab9f20c6',
                            '42564382-7bf8-424e-8560-68b5b0a7897a','8be12981-5829-487b-8769-90a8a479d1b0')));
DROP POLICY IF EXISTS hvac_case_review_read ON public.course_practical_reviews;
CREATE POLICY hvac_case_review_read ON public.course_practical_reviews AS RESTRICTIVE
FOR SELECT TO authenticated, anon USING (
  (hvac_observation IS NULL AND NOT competency_results ?| ARRAY['hvac.8.1','hvac.9.1','hvac.10.1','hvac.12.1'])
  OR EXISTS (SELECT 1 FROM public.course_practical_submissions s
             WHERE s.id=submission_id AND s.learner_id=(SELECT auth.uid())));

-- Protect reviewed evidence even from an accidental privileged upsert.
CREATE OR REPLACE FUNCTION rpc_private.guard_hvac_case_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME='course_practical_reviews' THEN
    IF EXISTS (SELECT 1 FROM public.course_practical_submissions s
               WHERE s.id=OLD.submission_id AND s.interaction_id LIKE 'hvac-written:%') THEN
      RAISE EXCEPTION 'HVAC_REVIEW_IMMUTABLE' USING ERRCODE='42501';
    END IF;
  ELSIF OLD.interaction_id LIKE 'hvac-written:%' THEN
    IF TG_OP='DELETE' OR OLD.status <> 'submitted' OR NEW.status NOT IN ('approved','revision_required','rejected')
      OR (to_jsonb(OLD)-'status'-'updated_at') IS DISTINCT FROM (to_jsonb(NEW)-'status'-'updated_at')
      OR NOT EXISTS(SELECT 1 FROM public.course_practical_reviews r
                    WHERE r.submission_id=OLD.id AND r.decision=NEW.status AND r.reviewer_id<>OLD.learner_id)
    THEN RAISE EXCEPTION 'HVAC_ATTEMPT_IMMUTABLE' USING ERRCODE='42501'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rpc_private.guard_hvac_case_evidence() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_hvac_case ON public.course_practical_submissions;
CREATE TRIGGER guard_hvac_case BEFORE UPDATE OR DELETE ON public.course_practical_submissions
FOR EACH ROW EXECUTE FUNCTION rpc_private.guard_hvac_case_evidence();
DROP TRIGGER IF EXISTS guard_hvac_review ON public.course_practical_reviews;
CREATE TRIGGER guard_hvac_review BEFORE UPDATE OR DELETE ON public.course_practical_reviews
FOR EACH ROW EXECUTE FUNCTION rpc_private.guard_hvac_case_evidence();

-- Match the learner to the canonical program/course and, for review, the assigned
-- cohort. Never use a generic staff or owner role as an instructor assignment.
CREATE OR REPLACE FUNCTION rpc_private.hvac_case_enrolled(p_learner uuid,p_teacher uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.program_enrollments e
    JOIN public.profiles p ON p.id=coalesce(e.user_id,e.student_id)
    JOIN public.courses c ON c.id='d48c61c4-8880-4d9d-9ab5-fab4dd51b201' AND c.is_active AND c.status='published'
    WHERE p.id=p_learner AND p.is_active AND NOT coalesce(p.suspended,false)
      AND (e.course_id=c.id OR (e.course_id IS NULL AND e.program_id=c.program_id))
      AND e.status IN ('active','enrolled','in_progress','confirmed')
      AND e.access_granted_at IS NOT NULL AND e.revoked_at IS NULL AND e.suspended_at IS NULL AND e.cancelled_at IS NULL
      AND coalesce(e.enrollment_state::text,'') NOT IN ('withdrawn','revoked','rejected','suspended','cancelled')
      AND (p_teacher IS NULL OR (p_teacher <> p_learner AND EXISTS (
        SELECT 1 FROM public.instructor_assignments a
        WHERE a.course_id=c.id AND a.instructor_id=p_teacher AND a.active
          AND a.role='instructor' AND (a.program_id IS NULL OR a.program_id=c.program_id)
          AND (a.cohort_id IS NULL OR a.cohort_id=e.cohort_id))))
  )
$$;
REVOKE ALL ON FUNCTION rpc_private.hvac_case_enrolled(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rpc_private.hvac_case_enrolled(uuid,uuid) TO service_role;

-- Called only by the authenticated LMS route after session, preview, workbook,
-- pacing and rubric checks. The authenticated browser never supplies p_actor.
CREATE OR REPLACE FUNCTION public.hvac_workbook_attempts(p_actor uuid,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.hvac_workbook_attempts(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_workbook_attempts(uuid,text,jsonb) TO service_role;

-- BEGIN HVAC educator lesson gate
-- Service readers resolve an explicit actor after authentication. The private
-- teacher branch must require the same current receipt as the classroom.
-- Keep the separate learner and admin branches of can_access_lesson intact.
CREATE OR REPLACE FUNCTION rpc_private.assigned_educator_lesson_for_user_read(p_user uuid, p_lesson uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(auth.uid() = p_user OR auth.role() = 'service_role', false) AND EXISTS (
    SELECT 1
    FROM public.course_lessons l
    JOIN public.courses c ON c.id = l.course_id
    JOIN public.instructor_assignments a ON a.course_id = c.id
    JOIN public.profiles p ON p.id = a.instructor_id
    WHERE l.id = p_lesson AND l.is_published AND l.status = 'published'
      AND c.is_active AND c.status = 'published'
      AND a.instructor_id = p_user AND a.active
      AND p.role IN ('instructor', 'program_holder') AND p.is_active IS TRUE
      AND NOT coalesce(p.suspended, false)
      AND (c.id <> 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid OR EXISTS (
        SELECT 1
        FROM public.instructor_curriculum_licenses lic
        JOIN public.agreement_versions v
          ON v.agreement_type::text = lic.agreement_type AND v.is_current
          AND v.version = lic.agreement_version AND v.current_version = lic.agreement_version
          AND v.document_hash = lic.agreement_hash
        JOIN public.license_agreement_acceptances acc
          ON acc.user_id = lic.user_id AND acc.agreement_type::text = lic.agreement_type
          AND acc.document_version = lic.agreement_version
          AND acc.id::text = lic.signature_receipt->>'acceptanceId'
        WHERE lic.user_id = a.instructor_id AND lic.status = 'active' AND lic.revoked_at IS NULL
          AND lic.agreement_type = 'instructor_curriculum_ip'
          AND lic.agreement_version = '2.0'
          AND lic.agreement_hash = 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926'
          AND (SELECT count(*) FROM public.agreement_versions av
               WHERE av.agreement_type::text = lic.agreement_type AND av.is_current) = 1
      ))
  )
$$;
REVOKE ALL ON FUNCTION rpc_private.assigned_educator_lesson_for_user_read(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rpc_private.assigned_educator_lesson_for_user_read(uuid,uuid) TO authenticated,service_role;
-- END HVAC educator lesson gate

-- Raw service-call rows contain the randomized fault seed. Learners resume
-- through the owner-bound LMS route, which returns only observations and results.
-- Existing MFA and write restrictions continue to apply to the entire namespace.
DROP POLICY IF EXISTS hvac_service_call_private ON public.interaction_progress;
CREATE POLICY hvac_service_call_private ON public.interaction_progress AS RESTRICTIVE
FOR SELECT TO PUBLIC USING (
  interaction_id NOT LIKE 'hvac-sim:service-call:%' OR (
    learner_id <> auth.uid() AND interaction_type='simulation'
    AND lesson_id='a605aae6-9e8f-48aa-bd47-d686059f2a9f'::uuid
    AND course_id='d48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid
    AND rpc_private.can_review_hvac_simulation(learner_id,course_id)
  )
);

-- Bind the authenticated database subject to the verified HTTP subject before
-- any server-side read or write. An incomplete rollout fails closed.
CREATE OR REPLACE FUNCTION public.hvac_service_call_owner()
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT auth.uid() WHERE public.hvac_simulation_session_ready() AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
    WHERE c.oid='public.interaction_progress'::regclass AND c.relrowsecurity
      AND p.polname='hvac_service_call_private' AND NOT p.polpermissive AND p.polcmd='r'
      AND p.polroles=ARRAY[0]::oid[] AND md5(pg_get_expr(p.polqual,p.polrelid))='e7292d1bc5aa906ec1f631f2ca1be183'
  )
$$;
REVOKE ALL ON FUNCTION public.hvac_service_call_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hvac_service_call_owner() TO authenticated;
