-- Canonical Studio data is privileged Admin data. Require admin role + AAL2 for
-- authenticated access; service-role access is unaffected by RLS.
--
-- Replay guard (2027-01-02): all eight policies created below already
-- exist on the production-shaped database (verified in pg_policies;
-- the applied twin 20260820032637 created them), so each unguarded
-- CREATE POLICY failed with 42710. Each creation is now preceded by
-- DROP POLICY IF EXISTS, the pattern this file already uses for the
-- legacy policies it removes; the definitions are unchanged.

DROP POLICY IF EXISTS admin_all ON public.devstudio_chat_log;
DROP POLICY IF EXISTS user_own ON public.devstudio_chat_log;

DROP POLICY IF EXISTS devstudio_chat_log_admin_aal2_select ON public.devstudio_chat_log;
CREATE POLICY devstudio_chat_log_admin_aal2_select
  ON public.devstudio_chat_log FOR SELECT TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
DROP POLICY IF EXISTS devstudio_chat_log_admin_aal2_insert ON public.devstudio_chat_log;
CREATE POLICY devstudio_chat_log_admin_aal2_insert
  ON public.devstudio_chat_log FOR INSERT TO authenticated
  WITH CHECK (
    rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
    AND (user_id IS NULL OR user_id = auth.uid())
  );
DROP POLICY IF EXISTS devstudio_chat_log_admin_aal2_update ON public.devstudio_chat_log;
CREATE POLICY devstudio_chat_log_admin_aal2_update
  ON public.devstudio_chat_log FOR UPDATE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()))
  WITH CHECK (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
DROP POLICY IF EXISTS devstudio_chat_log_admin_aal2_delete ON public.devstudio_chat_log;
CREATE POLICY devstudio_chat_log_admin_aal2_delete
  ON public.devstudio_chat_log FOR DELETE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));

DROP POLICY IF EXISTS "Users can delete own conversations" ON public.studio_conversations;
DROP POLICY IF EXISTS "Users can insert own conversations" ON public.studio_conversations;
DROP POLICY IF EXISTS "Users can update own conversations" ON public.studio_conversations;
DROP POLICY IF EXISTS "Users can view own conversations" ON public.studio_conversations;

DROP POLICY IF EXISTS studio_conversations_admin_aal2_select ON public.studio_conversations;
CREATE POLICY studio_conversations_admin_aal2_select
  ON public.studio_conversations FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );
DROP POLICY IF EXISTS studio_conversations_admin_aal2_insert ON public.studio_conversations;
CREATE POLICY studio_conversations_admin_aal2_insert
  ON public.studio_conversations FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );
DROP POLICY IF EXISTS studio_conversations_admin_aal2_update ON public.studio_conversations;
CREATE POLICY studio_conversations_admin_aal2_update
  ON public.studio_conversations FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );
DROP POLICY IF EXISTS studio_conversations_admin_aal2_delete ON public.studio_conversations;
CREATE POLICY studio_conversations_admin_aal2_delete
  ON public.studio_conversations FOR DELETE TO authenticated
  USING (
    user_id = auth.uid()
    AND rpc_private.is_admin()
    AND (SELECT security_private.privileged_session_mfa_satisfied())
  );
