-- A populated workforce overview also reads placements for the permitted learners.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM private.qa_environment_identity WHERE project_ref = 'isdgjcdabhxxozarmxta') THEN
    RAISE EXCEPTION 'QA identity mismatch';
  END IF;
END;
$guard$;
ALTER TABLE public.wioa_participants ADD COLUMN participant_name text,
  ADD COLUMN participant_email text, ADD COLUMN first_name text, ADD COLUMN last_name text;
CREATE TABLE public.placement_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  enrollment_id uuid, tenant_id uuid, employer_name text, job_title text, start_date date,
  status text DEFAULT 'pending', verification_method text, verified_at timestamptz, notes text
);
ALTER TABLE public.placement_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.placement_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.placement_records TO service_role;
CREATE INDEX qa_placement_learner_idx ON public.placement_records(learner_id, id);
NOTIFY pgrst, 'reload schema';
