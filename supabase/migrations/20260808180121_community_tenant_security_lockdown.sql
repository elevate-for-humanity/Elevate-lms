-- 20260808180121_community_tenant_security_lockdown: record of the migration applied to production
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

-- Community tenant isolation + legacy RLS bypass removal.
CREATE OR REPLACE FUNCTION public.same_community_tenant(p_other_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.profiles me
    JOIN public.profiles other_user
      ON other_user.id = p_other_user
     AND other_user.tenant_id IS NOT DISTINCT FROM me.tenant_id
    WHERE me.id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.same_community_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.same_community_tenant(uuid) TO authenticated;

DROP POLICY IF EXISTS auth_read_messages ON public.messages;
DROP POLICY IF EXISTS users_send ON public.messages;
DROP POLICY IF EXISTS users_own ON public.messages;
DROP POLICY IF EXISTS "Users can view own messages" ON public.messages;
CREATE POLICY "Users can view own messages" ON public.messages
  FOR SELECT TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = recipient_id);
DROP POLICY IF EXISTS "Users can send messages" ON public.messages;
CREATE POLICY "Users can send messages" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND public.can_start_community_message(sender_id, recipient_id)
  );

DROP POLICY IF EXISTS community_posts_authenticated_read ON public.community_posts;
CREATE POLICY community_posts_authenticated_read ON public.community_posts
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.same_community_tenant(user_id));

DROP POLICY IF EXISTS community_follows_read ON public.community_follows;
CREATE POLICY community_follows_read ON public.community_follows
  FOR SELECT TO authenticated
  USING (auth.uid() = follower_id OR auth.uid() = following_id);

DROP POLICY IF EXISTS study_group_members_authenticated_read ON public.study_group_members;
CREATE POLICY study_group_members_authenticated_read ON public.study_group_members
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS study_groups_authenticated_read ON public.study_groups;
CREATE POLICY study_groups_authenticated_read ON public.study_groups
  FOR SELECT TO authenticated
  USING (created_by = auth.uid() OR public.same_community_tenant(created_by));

DROP POLICY IF EXISTS "Forum topics viewable by authenticated users" ON public.forum_topics;
CREATE POLICY "Forum topics viewable by authenticated users" ON public.forum_topics
  FOR SELECT TO authenticated
  USING (author_id = auth.uid() OR public.same_community_tenant(author_id::uuid));

DROP POLICY IF EXISTS "Forum replies viewable by authenticated users" ON public.forum_replies;
CREATE POLICY "Forum replies viewable by authenticated users" ON public.forum_replies
  FOR SELECT TO authenticated
  USING (author_id = auth.uid() OR public.same_community_tenant(author_id::uuid));

DROP POLICY IF EXISTS "Forum upvotes viewable by authenticated users" ON public.forum_upvotes;
CREATE POLICY "Forum upvotes viewable by authenticated users" ON public.forum_upvotes
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.same_community_tenant(user_id));

DROP POLICY IF EXISTS community_mentions_read ON public.community_mentions;
CREATE POLICY community_mentions_read ON public.community_mentions
  FOR SELECT TO authenticated
  USING (auth.uid() = created_by OR auth.uid() = mentioned_user_id);
