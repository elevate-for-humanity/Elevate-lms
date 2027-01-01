-- 20260808180521_notifications_media_security_lockdown: record of the migration applied to production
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

DROP POLICY IF EXISTS auth_read_notifications ON public.notifications;
CREATE OR REPLACE FUNCTION public.can_read_community_media(p_folder text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  owner_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_folder IS NULL THEN RETURN false; END IF;
  BEGIN
    owner_id := p_folder::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN owner_id = auth.uid() OR public.same_community_tenant(owner_id) OR public.is_admin();
END;
$$;
REVOKE ALL ON FUNCTION public.can_read_community_media(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_community_media(text) TO authenticated;
DROP POLICY IF EXISTS community_media_authenticated_read ON storage.objects;
CREATE POLICY community_media_authenticated_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'community-media'
    AND public.can_read_community_media((storage.foldername(name))[1])
  );
