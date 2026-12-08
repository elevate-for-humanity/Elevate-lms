-- Isolated QA only: restore the production billing exemption schema contract.
-- Source: supabase/migrations/20260922194500_billing_access_exemptions.sql
-- and current production schema metadata, checked December 7, 2026.
-- Never replay the source migration's customer-specific data insert.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $qa$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA_BILLING_IDENTITY_REQUIRED';
  END IF;
  IF (SELECT array_agg(project_ref) FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'QA_BILLING_WRONG_PROJECT';
  END IF;
  IF (SELECT count(*) FROM public.tenants WHERE slug = 'elevate-lms-qa') <> 1 THEN
    RAISE EXCEPTION 'QA_BILLING_TENANT_REQUIRED';
  END IF;
  IF to_regclass('public.billing_access_exemptions') IS NOT NULL THEN
    RAISE EXCEPTION 'QA_BILLING_EXISTING_SCHEMA';
  END IF;
END;
$qa$;

CREATE TABLE public.billing_access_exemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at)
);
CREATE INDEX billing_access_exemptions_user_active_idx
  ON public.billing_access_exemptions(user_id, expires_at DESC)
  WHERE status = 'active';
ALTER TABLE public.billing_access_exemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_access_exemptions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRIGGER,TRUNCATE
  ON public.billing_access_exemptions TO service_role;
CREATE POLICY billing_access_exemptions_deny_direct_client_access
  ON public.billing_access_exemptions FOR ALL TO anon,authenticated
  USING (false) WITH CHECK (false);
COMMENT ON TABLE public.billing_access_exemptions IS
  'Auditable, time-limited exceptions to overdue-invoice login enforcement. Invoices remain due and visible.';

DO $verify$
DECLARE
  principal text;
  privilege_name text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.billing_access_exemptions'::regclass) THEN
    RAISE EXCEPTION 'QA_BILLING_RLS_REQUIRED';
  END IF;
  FOREACH principal IN ARRAY ARRAY['anon','authenticated'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','REFERENCES','TRIGGER','TRUNCATE'] LOOP
      IF has_table_privilege(principal,'public.billing_access_exemptions',privilege_name) THEN
        RAISE EXCEPTION 'QA_BILLING_UNEXPECTED_CLIENT_GRANT';
      END IF;
    END LOOP;
  END LOOP;
  FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
    IF NOT has_table_privilege('service_role','public.billing_access_exemptions',privilege_name) THEN
      RAISE EXCEPTION 'QA_BILLING_SERVICE_GRANT_REQUIRED';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.billing_access_exemptions) THEN
    RAISE EXCEPTION 'QA_BILLING_UNEXPECTED_DATA';
  END IF;
END;
$verify$;
NOTIFY pgrst, 'reload schema';
COMMIT;
