-- Align persistent Dev Studio jobs/documents with the Admin-only + AAL2 boundary.
--
-- Replay guard (2027-01-02): both policies created below already exist
-- on the production-shaped database (verified in pg_policies; the
-- applied twin 20260820100915 created them), so each unguarded CREATE
-- POLICY failed with 42710. Each creation is now preceded by DROP
-- POLICY IF EXISTS, the pattern this file already uses above; the
-- definitions are unchanged.
ALTER TABLE public.devstudio_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devstudio_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS devstudio_documents_admin_read ON public.devstudio_documents;
DROP POLICY IF EXISTS devstudio_documents_own ON public.devstudio_documents;
DROP POLICY IF EXISTS devstudio_jobs_own ON public.devstudio_jobs;
DROP POLICY IF EXISTS devstudio_jobs_super_admin_read ON public.devstudio_jobs;

DROP POLICY IF EXISTS devstudio_documents_admin_aal2_all ON public.devstudio_documents;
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

DROP POLICY IF EXISTS devstudio_jobs_admin_aal2_all ON public.devstudio_jobs;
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
