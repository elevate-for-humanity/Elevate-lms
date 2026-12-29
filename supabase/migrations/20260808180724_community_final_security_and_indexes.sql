-- 20260808180724_community_final_security_and_indexes: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.can_read_community_post(p_post_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.community_posts p
    WHERE p.id = p_post_id
      AND (p.user_id = auth.uid() OR public.same_community_tenant(p.user_id) OR public.is_admin())
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_community_post(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_community_post(uuid) TO authenticated;
DROP POLICY IF EXISTS community_post_comments_read ON public.community_post_comments;
CREATE POLICY community_post_comments_read ON public.community_post_comments FOR SELECT TO authenticated USING (public.can_read_community_post(post_id));
DROP POLICY IF EXISTS community_post_likes_read ON public.community_post_likes;
CREATE POLICY community_post_likes_read ON public.community_post_likes FOR SELECT TO authenticated USING (public.can_read_community_post(post_id));
DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin() OR public.is_super_admin());
DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_update ON public.notifications FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.is_admin() OR public.is_super_admin()) WITH CHECK (user_id = auth.uid() OR public.is_admin() OR public.is_super_admin());
CREATE INDEX IF NOT EXISTS community_posts_created_desc_idx ON public.community_posts (created_at DESC);
CREATE INDEX IF NOT EXISTS community_posts_user_created_desc_idx ON public.community_posts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS community_follows_following_created_desc_idx ON public.community_follows (following_id, created_at DESC);
CREATE INDEX IF NOT EXISTS community_mentions_mentioned_created_desc_idx ON public.community_mentions (mentioned_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS study_groups_created_desc_idx ON public.study_groups (created_at DESC);
CREATE INDEX IF NOT EXISTS study_groups_created_by_idx ON public.study_groups (created_by);
CREATE INDEX IF NOT EXISTS messages_pair_created_desc_idx ON public.messages (sender_id, recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_recipient_sender_created_desc_idx ON public.messages (recipient_id, sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS community_notifications_user_created_desc_idx ON public.community_notifications (user_id, created_at DESC);
