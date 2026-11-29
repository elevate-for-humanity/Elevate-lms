-- QA ONLY: application-document preflight failed with PGRST205 before any
-- fixture provisioning on PR #2912. Restore the missing requirement-definition
-- table; uploads and identity/approval records are neither copied nor changed.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $qa$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL OR
     (SELECT array_agg(project_ref ORDER BY project_ref) FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'Document requirement parity requires the isolated QA identity';
  END IF;
  IF to_regclass('public.document_requirements') IS NOT NULL THEN
    RAISE EXCEPTION 'Document requirement stage refuses an existing relation';
  END IF;
  IF to_regclass('public.programs') IS NULL THEN
    RAISE EXCEPTION 'Document requirement program prerequisite missing';
  END IF;
END;
$qa$;

CREATE TABLE public.document_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL,
  document_type text NOT NULL,
  name text NOT NULL,
  description text,
  instructions text,
  is_required boolean NOT NULL DEFAULT true,
  required boolean NOT NULL DEFAULT true,
  accepted_formats text[] NOT NULL DEFAULT ARRAY['pdf','jpg','jpeg','png','webp']::text[],
  max_file_size bigint NOT NULL DEFAULT 10485760 CHECK (max_file_size > 0),
  due_stage text NOT NULL DEFAULT 'enrollment' CHECK (due_stage IN ('application','enrollment','completion')),
  program_id uuid REFERENCES public.programs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX qa_document_requirement_generic_type
  ON public.document_requirements(role,document_type) WHERE program_id IS NULL;
CREATE UNIQUE INDEX qa_document_requirement_program_type
  ON public.document_requirements(role,document_type,program_id) WHERE program_id IS NOT NULL;
ALTER TABLE public.document_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_requirements FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.document_requirements TO service_role;
GRANT SELECT ON public.document_requirements TO authenticated;
CREATE POLICY qa_document_requirement_definitions_read
  ON public.document_requirements FOR SELECT TO authenticated USING (true);

-- Existing source-defined employer requirement templates only:
-- supabase/migrations/20260302100000_employer_onboarding_lifecycle.sql.
-- No applicant, signed evidence, approval, or invented learner obligation is seeded.
INSERT INTO public.document_requirements(role,document_type,name,description)
VALUES
  ('employer','coi_general_liability','General Liability COI','Certificate of Insurance — minimum $1M per occurrence / $2M aggregate'),
  ('employer','coi_workers_comp','Workers Compensation','Workers Compensation insurance proof as required by Indiana Code IC 22-3'),
  ('employer','business_license','Business License','Current business license or registration'),
  ('employer','ein_verification','Tax ID (EIN)','IRS EIN verification letter or W-9'),
  ('employer','supervisor_designation','Supervisor Designation','Designated supervisor/mentor for apprentices and trainees'),
  ('employer','employer_mou','Employer Partnership Agreement','Signed Memorandum of Understanding');
NOTIFY pgrst, 'reload schema';
COMMIT;
