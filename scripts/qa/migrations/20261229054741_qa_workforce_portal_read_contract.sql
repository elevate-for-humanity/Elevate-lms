-- Match the columns read by getWorkforceContext and allRows during QA sign-in.
-- Keep the fixture's composite key and restrict WIOA reads to the server.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM private.qa_environment_identity WHERE project_ref = 'isdgjcdabhxxozarmxta') THEN
    RAISE EXCEPTION 'QA identity mismatch';
  END IF;
END;
$guard$;

ALTER TABLE public.case_manager_assignments
  ADD COLUMN id text GENERATED ALWAYS AS (application_id::text || ':' || case_manager_id::text) STORED;
CREATE TABLE public.wioa_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  case_manager_id uuid REFERENCES public.case_managers(id) ON DELETE CASCADE
);
ALTER TABLE public.wioa_participants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wioa_participants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wioa_participants TO service_role;
CREATE INDEX qa_wioa_case_manager_idx ON public.wioa_participants(case_manager_id, id);
CREATE INDEX qa_wioa_user_idx ON public.wioa_participants(user_id);
NOTIFY pgrst, 'reload schema';
