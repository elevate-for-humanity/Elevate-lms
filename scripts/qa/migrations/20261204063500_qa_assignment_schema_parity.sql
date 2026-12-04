-- Isolated QA only. Restore missing assignment relations required by the LMS
-- lesson-requirements, submission and grading paths. Structure verified against
-- production a12083cf; baseline 20260227000004 plus subsequent schema changes.
-- No production data is copied. Direct browser grants remain denied as in prod.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $qa$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA_ASSIGNMENT_IDENTITY_REQUIRED';
  END IF;
  IF (SELECT array_agg(project_ref) FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'QA_ASSIGNMENT_WRONG_PROJECT';
  END IF;
  IF (SELECT count(*) FROM public.tenants WHERE slug = 'elevate-lms-qa') <> 1 THEN
    RAISE EXCEPTION 'QA_ASSIGNMENT_TENANT_REQUIRED';
  END IF;
  IF to_regclass('public.assignments') IS NOT NULL OR
     to_regclass('public.assignment_submissions') IS NOT NULL OR
     to_regprocedure('private.qa_assignment_auto_tenant()') IS NOT NULL THEN
    RAISE EXCEPTION 'QA_ASSIGNMENT_PARTIAL_OR_EXISTING_SCHEMA';
  END IF;
END;
$qa$;

CREATE TABLE public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid,
  lesson_id uuid,
  title text NOT NULL,
  description text,
  instructions text,
  max_points numeric(10,2) DEFAULT 100,
  due_date timestamptz,
  allow_late_submission boolean DEFAULT true,
  late_penalty_percent numeric(5,2) DEFAULT 0,
  submission_type text CHECK (submission_type IN ('file','text','url','multiple')),
  max_file_size_mb integer DEFAULT 10,
  allowed_file_types text[],
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  tenant_id uuid REFERENCES public.tenants(id),
  points_possible integer
);
CREATE TABLE public.assignment_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid REFERENCES public.assignments(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  submission_text text,
  submission_url text,
  file_paths text[],
  status text DEFAULT 'draft' CHECK (status IN ('draft','submitted','graded','returned')),
  submitted_at timestamptz,
  graded_at timestamptz,
  grade numeric(10,2),
  feedback text,
  graded_by uuid REFERENCES auth.users(id),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  course_id uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  comment text,
  file_path text,
  files jsonb,
  student_id uuid,
  UNIQUE (assignment_id,user_id)
);
CREATE INDEX idx_assignments_course ON public.assignments(course_id);
CREATE INDEX idx_assignments_lesson ON public.assignments(lesson_id);
CREATE INDEX idx_assignments_tenant_id ON public.assignments(tenant_id);
CREATE INDEX idx_submissions_assignment ON public.assignment_submissions(assignment_id);
CREATE INDEX idx_submissions_user ON public.assignment_submissions(user_id);
CREATE INDEX idx_fk_assignment_submissions_1af934894ffd ON public.assignment_submissions(graded_by);
CREATE INDEX idx_fk_assignment_submissions_55eaf9b1dc17 ON public.assignment_submissions(course_id);

-- Equivalent tenant population for this isolated project, with the QA tenant
-- as fallback rather than the production tenant. Scope to this new table only.
CREATE FUNCTION private.qa_assignment_auto_tenant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NEW.tenant_id IS NULL THEN
    IF auth.uid() IS NOT NULL THEN
      SELECT tenant_id INTO NEW.tenant_id FROM public.profiles WHERE id = auth.uid();
    END IF;
    IF NEW.tenant_id IS NULL THEN
      SELECT id INTO STRICT NEW.tenant_id FROM public.tenants WHERE slug = 'elevate-lms-qa';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION private.qa_assignment_auto_tenant() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_auto_tenant_assignments BEFORE INSERT ON public.assignments
FOR EACH ROW EXECUTE FUNCTION private.qa_assignment_auto_tenant();

-- Both production tables currently grant access only to service_role.
-- Deny by default for direct client roles; do not copy inactive permissive
-- production policies into QA or permit future accidental browser access.
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assignments,public.assignment_submissions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRIGGER,TRUNCATE
ON public.assignments,public.assignment_submissions TO service_role;

-- Fail atomically if grants, RLS or structural parity differ.
DO $verify$
DECLARE
  relation_name text;
  principal text;
  privilege_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['assignments','assignment_submissions'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = format('public.%I',relation_name)::regclass) THEN
      RAISE EXCEPTION 'QA_ASSIGNMENT_RLS_REQUIRED';
    END IF;
    FOREACH principal IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','REFERENCES','TRIGGER','TRUNCATE'] LOOP
        IF has_table_privilege(principal,format('public.%I',relation_name),privilege_name) THEN
          RAISE EXCEPTION 'QA_ASSIGNMENT_UNEXPECTED_CLIENT_GRANT';
        END IF;
      END LOOP;
    END LOOP;
    IF NOT has_table_privilege('service_role',format('public.%I',relation_name),'SELECT')
       OR NOT has_table_privilege('service_role',format('public.%I',relation_name),'INSERT')
       OR NOT has_table_privilege('service_role',format('public.%I',relation_name),'UPDATE')
       OR NOT has_table_privilege('service_role',format('public.%I',relation_name),'DELETE') THEN
      RAISE EXCEPTION 'QA_ASSIGNMENT_SERVICE_GRANT_REQUIRED';
    END IF;
  END LOOP;
END;
$verify$;
NOTIFY pgrst, 'reload schema';
COMMIT;
