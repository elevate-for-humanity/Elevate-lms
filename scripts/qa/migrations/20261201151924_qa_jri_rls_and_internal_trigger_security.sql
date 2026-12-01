-- QA security repair for project isdgjcdabhxxozarmxta.
-- JRI is accessed through role-checked server endpoints and the service role.
-- No participant rows are inserted, changed, or removed.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE public.jri_participants ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.jri_participants FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES (id, elevateforhumanity, created_at, updated_at, status, user_id, program, enrolled_at, employment_status)
  ON TABLE public.jri_participants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.jri_participants TO service_role;

DO $repair$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.jri_participants'::regclass
      AND polname = 'jri_participants_service_role'
  ) THEN
    CREATE POLICY jri_participants_service_role
      ON public.jri_participants
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END
$repair$;

-- Trigger execution remains attached to its existing tables.
-- These functions are not intended as public RPC endpoints.
REVOKE EXECUTE ON FUNCTION public.paris_ledger_deletion_gate()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.route_application_to_program_holder_v1()
  FROM PUBLIC, anon, authenticated;

-- All three functions use only trigger records and pg_catalog built-ins.
ALTER FUNCTION public.mark_forwarding_settings_changed() SET search_path = '';
ALTER FUNCTION public.normalize_application_contact() SET search_path = '';
ALTER FUNCTION public.update_workone_survey_updated_at() SET search_path = '';
