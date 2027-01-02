-- 20260824150244_canonical_studio_review_comments: record of the migration applied to production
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

CREATE TABLE IF NOT EXISTS public.studio_review_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_path text NOT NULL CHECK (char_length(file_path) BETWEEN 1 AND 500),
  branch text NOT NULL DEFAULT 'main' CHECK (char_length(branch) BETWEEN 1 AND 200),
  line_start integer NOT NULL CHECK (line_start > 0),
  line_end integer CHECK (line_end IS NULL OR line_end >= line_start),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  resolved boolean NOT NULL DEFAULT false,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS studio_review_comments_open_idx
  ON public.studio_review_comments (resolved, created_at DESC);

DROP TRIGGER IF EXISTS studio_review_comments_updated_at ON public.studio_review_comments;
CREATE TRIGGER studio_review_comments_updated_at
  BEFORE UPDATE ON public.studio_review_comments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.studio_review_comments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.studio_review_comments FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.studio_review_comments TO authenticated;

DROP POLICY IF EXISTS studio_review_comments_admin_aal2_select ON public.studio_review_comments;
DROP POLICY IF EXISTS studio_review_comments_admin_aal2_insert ON public.studio_review_comments;
DROP POLICY IF EXISTS studio_review_comments_admin_aal2_update ON public.studio_review_comments;

CREATE POLICY studio_review_comments_admin_aal2_select
  ON public.studio_review_comments FOR SELECT TO authenticated
  USING (
    rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );

CREATE POLICY studio_review_comments_admin_aal2_insert
  ON public.studio_review_comments FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );

CREATE POLICY studio_review_comments_admin_aal2_update
  ON public.studio_review_comments FOR UPDATE TO authenticated
  USING (
    rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  )
  WITH CHECK (
    rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );

COMMENT ON TABLE public.studio_review_comments IS
  'Canonical Admin Dev Studio file review comments; access requires Admin plus AAL2.';
