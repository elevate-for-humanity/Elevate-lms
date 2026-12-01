-- QA ONLY: elevate-lms-qa / isdgjcdabhxxozarmxta.
-- Install through the Supabase control plane after reviewing current catalogs.
-- This read-only, service-role-only RPC lets the existing browser preflight
-- detect access-control drift before it provisions disposable identities.
-- Keep this stage outside supabase/migrations. No application rows are read.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

DO $qa_identity$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA security preflight requires the isolated QA identity';
  END IF;
  IF (SELECT array_agg(project_ref ORDER BY project_ref)
      FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'QA security preflight refused outside the isolated project';
  END IF;
END;
$qa_identity$;

CREATE OR REPLACE FUNCTION public.qa_database_security_findings()
RETURNS TABLE (issue text, object_name text)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = ''
AS $security_findings$
  WITH public_tables AS (
    SELECT c.oid, c.relname, c.relrowsecurity
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  ), jri AS (
    SELECT * FROM public_tables WHERE relname = 'jri_participants'
  ), browser_roles(role_name) AS (
    VALUES ('anon'::text), ('authenticated'::text)
  ), internal_triggers(signature) AS (
    VALUES ('public.paris_ledger_deletion_gate()'::text),
           ('public.route_application_to_program_holder_v1()'::text)
  ), fixed_path_triggers(signature) AS (
    VALUES ('public.mark_forwarding_settings_changed()'::text),
           ('public.normalize_application_contact()'::text),
           ('public.update_workone_survey_updated_at()'::text)
  )
  SELECT 'QA_PUBLIC_TABLE_RLS_DISABLED'::text,
         pg_catalog.format('public.%I', t.relname)
  FROM public_tables t WHERE NOT t.relrowsecurity
  UNION ALL
  SELECT 'QA_JRI_TABLE_MISSING', 'public.jri_participants'
  WHERE NOT EXISTS (SELECT 1 FROM jri)
  UNION ALL
  SELECT 'QA_JRI_BROWSER_TABLE_PRIVILEGES', 'public.jri_participants:' || r.role_name
  FROM jri CROSS JOIN browser_roles r
  WHERE pg_catalog.has_table_privilege(r.role_name, jri.oid,
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
  UNION ALL
  SELECT 'QA_JRI_BROWSER_COLUMN_PRIVILEGES', 'public.jri_participants:' || r.role_name
  FROM jri CROSS JOIN browser_roles r
  WHERE pg_catalog.has_any_column_privilege(r.role_name, jri.oid,
    'SELECT,INSERT,UPDATE,REFERENCES')
  UNION ALL
  SELECT 'QA_JRI_SERVICE_PRIVILEGES_MISSING', 'public.jri_participants:service_role'
  FROM jri
  WHERE NOT (
    pg_catalog.has_table_privilege('service_role', jri.oid, 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', jri.oid, 'INSERT')
    AND pg_catalog.has_table_privilege('service_role', jri.oid, 'UPDATE')
    AND pg_catalog.has_table_privilege('service_role', jri.oid, 'DELETE')
  )
  UNION ALL
  SELECT 'QA_INTERNAL_TRIGGER_MISSING', f.signature
  FROM internal_triggers f
  WHERE pg_catalog.to_regprocedure(f.signature) IS NULL
  UNION ALL
  SELECT 'QA_INTERNAL_TRIGGER_BROWSER_EXECUTE', f.signature || ':' || r.role_name
  FROM internal_triggers f CROSS JOIN browser_roles r
  WHERE pg_catalog.has_function_privilege(r.role_name,
    pg_catalog.to_regprocedure(f.signature), 'EXECUTE')
  UNION ALL
  SELECT 'QA_TRIGGER_SEARCH_PATH_INVALID', f.signature
  FROM fixed_path_triggers f
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(f.signature)
  WHERE p.oid IS NULL OR NOT coalesce('search_path=""' = ANY(p.proconfig), false)
  UNION ALL
  SELECT 'QA_SECURITY_RPC_BROWSER_EXECUTE', 'public.qa_database_security_findings:' || r.role_name
  FROM browser_roles r
  WHERE pg_catalog.has_function_privilege(r.role_name,
    'public.qa_database_security_findings()', 'EXECUTE')
  UNION ALL
  SELECT 'QA_SECURITY_RPC_NOT_INVOKER', 'public.qa_database_security_findings'
  FROM pg_catalog.pg_proc p
  WHERE p.oid = 'public.qa_database_security_findings()'::pg_catalog.regprocedure
    AND p.prosecdef;
$security_findings$;

REVOKE ALL ON FUNCTION public.qa_database_security_findings()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_database_security_findings() TO service_role;
