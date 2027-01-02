-- 20260808180003_community_safe_directory_and_messaging: record of the migration applied to production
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

-- Safe community directory + messaging policies.
-- Never grant broad cross-user SELECT on public.profiles.

CREATE OR REPLACE FUNCTION public.get_community_members(p_search text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  full_name text,
  avatar_url text,
  role text,
  community_show_role boolean,
  community_allow_messages boolean,
  community_allow_follow boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH caller AS (
    SELECT tenant_id FROM public.profiles WHERE id = auth.uid()
  )
  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    CASE WHEN p.community_show_role THEN p.role::text ELSE NULL END AS role,
    p.community_show_role,
    p.community_allow_messages,
    p.community_allow_follow
  FROM public.profiles p
  CROSS JOIN caller c
  WHERE auth.uid() IS NOT NULL
    AND p.community_visible = true
    AND p.full_name IS NOT NULL
    AND p.tenant_id IS NOT DISTINCT FROM c.tenant_id
    AND (
      NULLIF(btrim(COALESCE(p_search, '')), '') IS NULL
      OR p.full_name ILIKE '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
    )
  ORDER BY p.full_name ASC
  LIMIT 250;
$$;

CREATE OR REPLACE FUNCTION public.get_community_member(p_member_id uuid)
RETURNS TABLE (
  id uuid,
  full_name text,
  avatar_url text,
  role text,
  community_visible boolean,
  community_show_role boolean,
  community_allow_messages boolean,
  community_allow_follow boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH caller AS (
    SELECT tenant_id FROM public.profiles WHERE id = auth.uid()
  )
  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    CASE WHEN p.community_show_role THEN p.role::text ELSE NULL END AS role,
    p.community_visible,
    p.community_show_role,
    p.community_allow_messages,
    p.community_allow_follow
  FROM public.profiles p
  CROSS JOIN caller c
  WHERE auth.uid() IS NOT NULL
    AND p.id = p_member_id
    AND p.tenant_id IS NOT DISTINCT FROM c.tenant_id
    AND (p.community_visible = true OR p.id = auth.uid())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_community_members(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_community_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_community_members(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_community_member(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_follow_community_member(p_target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH caller AS (
    SELECT tenant_id FROM public.profiles WHERE id = auth.uid()
  )
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles target
    CROSS JOIN caller c
    WHERE target.id = p_target
      AND target.id <> auth.uid()
      AND target.community_visible = true
      AND target.community_allow_follow = true
      AND target.tenant_id IS NOT DISTINCT FROM c.tenant_id
  );
$$;

CREATE OR REPLACE FUNCTION public.can_start_community_message(p_sender uuid, p_recipient uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sender_tenant uuid;
  sender_role text;
  recipient_tenant uuid;
  recipient_role text;
  recipient_visible boolean;
  recipient_allows boolean;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_sender OR p_sender = p_recipient THEN
    RETURN false;
  END IF;

  SELECT tenant_id, role::text INTO sender_tenant, sender_role
  FROM public.profiles WHERE id = p_sender;
  SELECT tenant_id, role::text, community_visible, community_allow_messages
  INTO recipient_tenant, recipient_role, recipient_visible, recipient_allows
  FROM public.profiles WHERE id = p_recipient;

  IF recipient_tenant IS DISTINCT FROM sender_tenant THEN RETURN false; END IF;

  IF EXISTS (
    SELECT 1 FROM public.messages m
    WHERE (m.sender_id = p_sender AND m.recipient_id = p_recipient)
       OR (m.sender_id = p_recipient AND m.recipient_id = p_sender)
  ) THEN RETURN true; END IF;

  IF sender_role IN ('admin','super_admin','staff','instructor')
     OR recipient_role IN ('admin','super_admin','staff','instructor') THEN
    RETURN true;
  END IF;

  RETURN COALESCE(recipient_visible, false) AND COALESCE(recipient_allows, false);
END;
$$;

REVOKE ALL ON FUNCTION public.can_follow_community_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_start_community_message(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_follow_community_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_start_community_message(uuid,uuid) TO authenticated;

DROP POLICY IF EXISTS community_follows_insert_own ON public.community_follows;
CREATE POLICY community_follows_insert_own ON public.community_follows
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = follower_id
    AND public.can_follow_community_member(following_id)
  );

DROP POLICY IF EXISTS "Users can send messages" ON public.messages;
CREATE POLICY "Users can send messages" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND public.can_start_community_message(sender_id, recipient_id)
  );

CREATE OR REPLACE FUNCTION public.mark_community_messages_read(p_other_user uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE changed integer;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  UPDATE public.messages
  SET read_at = COALESCE(read_at, now())
  WHERE sender_id = p_other_user
    AND recipient_id = auth.uid()
    AND read_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_community_messages_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_community_messages_read(uuid) TO authenticated;
