-- Isolated QA only. HVAC practical-submissions surface parity for project
-- isdgjcdabhxxozarmxta. Stages the surface whose absence forced
-- 20261229062710 to install public.hvac_workbook_attempts with
-- check_function_bodies locally off: tables
-- public.course_practical_submissions, public.course_practical_reviews,
-- public.learning_action_events, public.program_instructors, trigger
-- function rpc_private.guard_hvac_case_evidence (called by the surface's
-- two guard triggers), and rpc_private.hvac_case_enrolled -- all captured
-- verbatim from production (cuxzzpsyufcewtmicszk, 2026-12-29):
--   rpc_private.guard_hvac_case_evidence  md5(prosrc) b6752da2de2968ef4ce35b5cde1a4105
--   rpc_private.hvac_case_enrolled        md5(prosrc) 94b3eb1267e21c680c1aa2de08a132cf
--   public.hvac_workbook_attempts          md5(prosrc) 6a92fdb70229e887e03e53794a23b2b5
-- With the surface present, this file re-creates hvac_workbook_attempts
-- with function-body validation fully ON (no check_function_bodies
-- override anywhere in this file), so its
-- public.course_practical_submissions%ROWTYPE declaration genuinely
-- compiles against the staged table.
-- One dependency beyond the named surface, included deliberately and
-- named here: production's public.agreement_type enum carries five
-- values QA's enum lacks ('instructor_curriculum_ip', 'employer',
-- 'partner', 'invicta_user_agreement', 'invicta_terms_addendum', in that
-- order after 'apprenticeship_agreement'). The attempts function's
-- review branch joins public.license_agreement_acceptances on that enum,
-- and no acceptance row for the curriculum-IP agreement can exist in QA
-- until the value does -- the review branch could never execute in QA.
-- The five values are appended in production's order, making QA's enum
-- identical to production's; the change is purely additive.
-- Table ACLs, policies, indexes, constraints and triggers reproduce
-- production exactly (captured from pg_indexes / pg_policies /
-- pg_get_constraintdef / pg_get_triggerdef / relacl on production).
-- Do not replay into production; production already holds all of this.
-- Apply after 20261229062710 (qa_workbook_editor_and_hvac_attempts_function_parity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

-- Enum completion (see header): append production's five missing values
-- in production's order. Not used inside this file's transaction.
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'instructor_curriculum_ip';
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'employer';
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'partner';
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'invicta_user_agreement';
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'invicta_terms_addendum';

-- Trigger function for the surface's two guard triggers (verbatim).
CREATE OR REPLACE FUNCTION rpc_private.guard_hvac_case_evidence()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
END $function$;

REVOKE ALL ON FUNCTION rpc_private.guard_hvac_case_evidence() FROM PUBLIC, anon, authenticated, service_role;

-- Enrollment gate used by hvac_workbook_attempts (verbatim).
CREATE OR REPLACE FUNCTION rpc_private.hvac_case_enrolled(p_learner uuid, p_teacher uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;

REVOKE ALL ON FUNCTION rpc_private.hvac_case_enrolled(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_private.hvac_case_enrolled(uuid, uuid) TO service_role;

-- Tables (production definitions verbatim: columns, defaults,
-- constraints; indexes, RLS, grants, policies and triggers follow).
CREATE TABLE public.course_practical_submissions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  learner_id uuid NOT NULL,
  course_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  interaction_id text NOT NULL,
  competency_keys text[] DEFAULT '{}'::text[] NOT NULL,
  evidence jsonb DEFAULT '[]'::jsonb NOT NULL,
  learner_attestation boolean DEFAULT false NOT NULL,
  status text DEFAULT 'submitted'::text NOT NULL,
  submitted_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT course_practical_submissions_pkey PRIMARY KEY (id),
  CONSTRAINT course_practical_submissions_learner_id_lesson_id_interacti_key UNIQUE (learner_id, lesson_id, interaction_id),
  CONSTRAINT course_practical_submissions_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
  CONSTRAINT course_practical_submissions_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT course_practical_submissions_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.course_lessons(id) ON DELETE CASCADE,
  CONSTRAINT course_practical_submissions_interaction_id_check CHECK ((length(interaction_id) >= 1) AND (length(interaction_id) <= 240)),
  CONSTRAINT course_practical_submissions_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'in_review'::text, 'approved'::text, 'revision_required'::text, 'rejected'::text])))
);

CREATE TABLE public.course_practical_reviews (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  submission_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  decision text NOT NULL,
  competency_results jsonb DEFAULT '{}'::jsonb NOT NULL,
  comments text NOT NULL,
  reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
  hvac_observation jsonb,
  CONSTRAINT course_practical_reviews_pkey PRIMARY KEY (id),
  CONSTRAINT course_practical_reviews_decision_check CHECK ((decision = ANY (ARRAY['approved'::text, 'revision_required'::text, 'rejected'::text]))),
  CONSTRAINT course_practical_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES auth.users(id),
  CONSTRAINT course_practical_reviews_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.course_practical_submissions(id) ON DELETE CASCADE
);

CREATE TABLE public.learning_action_events (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  learner_id uuid NOT NULL,
  course_id uuid NOT NULL,
  lesson_id uuid,
  action text NOT NULL,
  source_type text NOT NULL,
  source_id uuid,
  payload jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT learning_action_events_pkey PRIMARY KEY (id),
  CONSTRAINT learning_action_events_action_check CHECK ((action = ANY (ARRAY['record_mastery'::text, 'unlock_next'::text, 'assign_remediation'::text, 'request_expert_review'::text]))),
  CONSTRAINT learning_action_events_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
  CONSTRAINT learning_action_events_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT learning_action_events_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.course_lessons(id) ON DELETE CASCADE
);

CREATE TABLE public.program_instructors (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  instructor_id uuid NOT NULL,
  program_id uuid NOT NULL,
  assigned_at timestamp with time zone DEFAULT now() NOT NULL,
  assigned_by uuid,
  is_primary boolean DEFAULT false NOT NULL,
  CONSTRAINT program_instructors_pkey PRIMARY KEY (id),
  CONSTRAINT program_instructors_instructor_id_program_id_key UNIQUE (instructor_id, program_id),
  CONSTRAINT program_instructors_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT program_instructors_instructor_id_fkey FOREIGN KEY (instructor_id) REFERENCES public.profiles(id) ON DELETE CASCADE,
  CONSTRAINT program_instructors_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(id) ON DELETE CASCADE
);

CREATE INDEX course_practical_learner_lesson_idx ON public.course_practical_submissions USING btree (learner_id, lesson_id);
CREATE INDEX course_practical_review_queue_idx ON public.course_practical_submissions USING btree (status, submitted_at);
CREATE INDEX course_practical_submissions_course_idx ON public.course_practical_submissions USING btree (course_id);
CREATE INDEX course_practical_submissions_lesson_idx ON public.course_practical_submissions USING btree (lesson_id);
CREATE INDEX course_practical_reviews_reviewer_idx ON public.course_practical_reviews USING btree (reviewer_id, reviewed_at DESC);
CREATE INDEX course_practical_reviews_submission_idx ON public.course_practical_reviews USING btree (submission_id, reviewed_at DESC);
CREATE INDEX learning_action_events_course_idx ON public.learning_action_events USING btree (course_id);
CREATE INDEX learning_action_events_lesson_idx ON public.learning_action_events USING btree (lesson_id);
CREATE INDEX learning_action_learner_course_idx ON public.learning_action_events USING btree (learner_id, course_id, created_at DESC);
CREATE INDEX idx_fk_program_instructors_8c3a8305931a ON public.program_instructors USING btree (assigned_by);
CREATE INDEX idx_program_instructors_instructor ON public.program_instructors USING btree (instructor_id);
CREATE INDEX idx_program_instructors_program ON public.program_instructors USING btree (program_id);

ALTER TABLE public.course_practical_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_practical_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_action_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.program_instructors ENABLE ROW LEVEL SECURITY;

-- Production grant sets (relacl): service_role full on all four;
-- program_instructors additionally grants SELECT to authenticated.
REVOKE ALL ON TABLE public.course_practical_submissions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_practical_submissions TO service_role;
REVOKE ALL ON TABLE public.course_practical_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_practical_reviews TO service_role;
REVOKE ALL ON TABLE public.learning_action_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.learning_action_events TO service_role;
REVOKE ALL ON TABLE public.program_instructors FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.program_instructors TO service_role;
GRANT SELECT ON TABLE public.program_instructors TO authenticated;

-- RLS policies (production expressions verbatim).
CREATE POLICY "learners read own practical submissions" ON public.course_practical_submissions
  FOR SELECT TO authenticated USING (learner_id = (SELECT auth.uid()));
CREATE POLICY "learners create own practical submissions" ON public.course_practical_submissions
  FOR INSERT TO authenticated WITH CHECK (learner_id = (SELECT auth.uid()) AND status = 'submitted'::text);
CREATE POLICY "learners resubmit own practical submissions" ON public.course_practical_submissions
  FOR UPDATE TO authenticated
  USING (learner_id = (SELECT auth.uid()) AND status = ANY (ARRAY['submitted'::text, 'revision_required'::text]))
  WITH CHECK (learner_id = (SELECT auth.uid()) AND status = 'submitted'::text);
CREATE POLICY "authorized reviewers read practical submissions" ON public.course_practical_submissions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'org_admin'::text, 'instructor'::text, 'staff'::text])));
CREATE POLICY "hvac_case_insert" ON public.course_practical_submissions
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (interaction_id NOT LIKE 'hvac-written:%'::text AND lesson_id <> ALL (ARRAY['5aeceec0-92a6-49d6-9218-cce0ab5c99e6'::uuid, '71f4a5cb-677e-49b2-bec1-a690ab9f20c6'::uuid, '42564382-7bf8-424e-8560-68b5b0a7897a'::uuid, '8be12981-5829-487b-8769-90a8a479d1b0'::uuid]));
CREATE POLICY "hvac_case_read" ON public.course_practical_submissions
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (interaction_id NOT LIKE 'hvac-written:%'::text OR learner_id = (SELECT auth.uid()));
CREATE POLICY "hvac_case_update" ON public.course_practical_submissions
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (interaction_id NOT LIKE 'hvac-written:%'::text AND lesson_id <> ALL (ARRAY['5aeceec0-92a6-49d6-9218-cce0ab5c99e6'::uuid, '71f4a5cb-677e-49b2-bec1-a690ab9f20c6'::uuid, '42564382-7bf8-424e-8560-68b5b0a7897a'::uuid, '8be12981-5829-487b-8769-90a8a479d1b0'::uuid]));

CREATE POLICY "participants read practical reviews" ON public.course_practical_reviews
  FOR SELECT TO authenticated
  USING (reviewer_id = (SELECT auth.uid()) OR EXISTS (SELECT 1 FROM public.course_practical_submissions s WHERE s.id = course_practical_reviews.submission_id AND s.learner_id = (SELECT auth.uid())));
CREATE POLICY "authorized reviewers create reviews" ON public.course_practical_reviews
  FOR INSERT TO authenticated
  WITH CHECK (reviewer_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'org_admin'::text, 'instructor'::text, 'staff'::text])));
CREATE POLICY "hvac_case_review_insert" ON public.course_practical_reviews
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.course_practical_submissions s WHERE s.id = course_practical_reviews.submission_id AND s.interaction_id NOT LIKE 'hvac-written:%'::text AND s.lesson_id <> ALL (ARRAY['5aeceec0-92a6-49d6-9218-cce0ab5c99e6'::uuid, '71f4a5cb-677e-49b2-bec1-a690ab9f20c6'::uuid, '42564382-7bf8-424e-8560-68b5b0a7897a'::uuid, '8be12981-5829-487b-8769-90a8a479d1b0'::uuid])));
CREATE POLICY "hvac_case_review_read" ON public.course_practical_reviews
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING ((hvac_observation IS NULL AND NOT (competency_results ?| ARRAY['hvac.8.1'::text, 'hvac.9.1'::text, 'hvac.10.1'::text, 'hvac.12.1'::text])) OR EXISTS (SELECT 1 FROM public.course_practical_submissions s WHERE s.id = course_practical_reviews.submission_id AND s.learner_id = (SELECT auth.uid())));

CREATE POLICY "learners read own learning actions" ON public.learning_action_events
  FOR SELECT TO authenticated USING (learner_id = (SELECT auth.uid()));

CREATE POLICY "Admins manage program_instructors" ON public.program_instructors
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = (SELECT auth.uid()) AND profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'staff'::text, 'org_admin'::text])));
CREATE POLICY "Instructors read own assignments" ON public.program_instructors
  FOR SELECT USING (instructor_id = (SELECT auth.uid()));

-- Guard triggers (production definitions verbatim).
CREATE TRIGGER guard_hvac_case BEFORE DELETE OR UPDATE ON public.course_practical_submissions
  FOR EACH ROW EXECUTE FUNCTION rpc_private.guard_hvac_case_evidence();
CREATE TRIGGER guard_hvac_review BEFORE DELETE OR UPDATE ON public.course_practical_reviews
  FOR EACH ROW EXECUTE FUNCTION rpc_private.guard_hvac_case_evidence();

-- Re-create hvac_workbook_attempts with body validation ON (verbatim
-- production definition; the %ROWTYPE declaration now resolves against
-- the staged course_practical_submissions). CREATE OR REPLACE preserves
-- the ACL parity set by 20261229062710.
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

DO $verify$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'rpc_private' AND p.proname = 'guard_hvac_case_evidence')
       IS DISTINCT FROM 'b6752da2de2968ef4ce35b5cde1a4105'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'rpc_private' AND p.proname = 'hvac_case_enrolled')
       IS DISTINCT FROM '94b3eb1267e21c680c1aa2de08a132cf'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'hvac_workbook_attempts')
       IS DISTINCT FROM '6a92fdb70229e887e03e53794a23b2b5'
     OR (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname IN
        ('course_practical_submissions', 'course_practical_reviews',
         'learning_action_events', 'program_instructors')) <> 4
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN
        ('course_practical_submissions', 'course_practical_reviews',
         'learning_action_events', 'program_instructors')) <> 14
     OR (SELECT count(*) FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'agreement_type' AND e.enumlabel IN
        ('instructor_curriculum_ip', 'employer', 'partner',
         'invicta_user_agreement', 'invicta_terms_addendum')) <> 5 THEN
    RAISE EXCEPTION 'QA hvac practical-submissions surface parity: verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
