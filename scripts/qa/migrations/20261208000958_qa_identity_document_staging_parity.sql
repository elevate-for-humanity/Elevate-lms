-- Isolated QA only. Match the production pre-account identity staging contract.
-- Evidence: PR #3200, browser job 147063400088; all three attempts failed
-- inserting documents.user_id=NULL before the intake POST could execute.
-- Do not copy production identity records or change any grants or policies.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $qa$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA_DOCUMENTS_IDENTITY_REQUIRED';
  END IF;
  IF (SELECT array_agg(project_ref) FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'QA_DOCUMENTS_WRONG_PROJECT';
  END IF;
  IF to_regclass('public.documents') IS NULL THEN
    RAISE EXCEPTION 'QA_DOCUMENTS_RELATION_REQUIRED';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.documents'::regclass)
     OR NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='documents'
         AND policyname='qa_documents_owner_read' AND cmd='SELECT'
         AND roles=ARRAY['authenticated']::name[]
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='documents'
         AND policyname='qa_documents_service' AND cmd='ALL'
         AND roles=ARRAY['service_role']::name[]
     )
     OR EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='documents'
         AND policyname NOT IN ('qa_documents_owner_read','qa_documents_service')
     )
     OR EXISTS (
       SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS p(privilege_name)
       WHERE has_table_privilege('anon','public.documents',p.privilege_name)
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conrelid='public.documents'::regclass
         AND conname='documents_user_id_fkey' AND contype='f'
         AND confrelid='auth.users'::regclass
     )
  THEN
    RAISE EXCEPTION 'QA_DOCUMENTS_ACCESS_BOUNDARY_MISMATCH';
  END IF;
END;
$qa$;

-- A staged identity has no auth user until application promotion.
-- The existing FK remains enforced for every non-null owner. RLS owner
-- equality does not match an unowned row; no direct client access is added.
ALTER TABLE public.documents ALTER COLUMN user_id DROP NOT NULL;

DO $verify$
BEGIN
  IF (SELECT attnotnull FROM pg_attribute
      WHERE attrelid='public.documents'::regclass AND attname='user_id'
        AND NOT attisdropped) IS DISTINCT FROM false
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.documents'::regclass)
     OR NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conrelid='public.documents'::regclass
         AND conname='documents_user_id_fkey' AND contype='f'
         AND confrelid='auth.users'::regclass
     )
     OR EXISTS (
       SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS p(privilege_name)
       WHERE has_table_privilege('anon','public.documents',p.privilege_name)
     )
  THEN
    RAISE EXCEPTION 'QA_DOCUMENTS_STAGING_PARITY_VERIFICATION_FAILED';
  END IF;
END;
$verify$;
NOTIFY pgrst, 'reload schema';
COMMIT;
