-- 20260820100915_harden_devstudio_jobs_documents_aal2: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Align persistent Dev Studio jobs/documents with the Admin-only + AAL2 boundary.
ALTER TABLE public.devstudio_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devstudio_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS devstudio_documents_admin_read ON public.devstudio_documents;
DROP POLICY IF EXISTS devstudio_documents_own ON public.devstudio_documents;
DROP POLICY IF EXISTS devstudio_jobs_own ON public.devstudio_jobs;
DROP POLICY IF EXISTS devstudio_jobs_super_admin_read ON public.devstudio_jobs;

CREATE POLICY devstudio_documents_admin_aal2_all
ON public.devstudio_documents
FOR ALL
TO authenticated
USING (
  rpc_private.is_admin()
  AND (SELECT security_private.privileged_session_mfa_satisfied())
)
WITH CHECK (
  rpc_private.is_admin()
  AND (SELECT security_private.privileged_session_mfa_satisfied())
  AND (user_id IS NULL OR user_id = auth.uid())
);

CREATE POLICY devstudio_jobs_admin_aal2_all
ON public.devstudio_jobs
FOR ALL
TO authenticated
USING (
  rpc_private.is_admin()
  AND (SELECT security_private.privileged_session_mfa_satisfied())
)
WITH CHECK (
  rpc_private.is_admin()
  AND (SELECT security_private.privileged_session_mfa_satisfied())
  AND user_id = auth.uid()
);
