-- Supersonic self-file walk defects (Dec 23, 2026): document upload broken.
--
-- Two independent breaks, both proven live with the QA tax persona:
--
-- 1. public.tax_return_documents was created (20261216010600) with RLS
--    policies but no table GRANTs for the `authenticated` role, so every
--    owner query fails with "permission denied for table
--    tax_return_documents" (PostgREST 42501) and the documents panel
--    answers "Unable to load documents."
--
-- 2. A family of ordinary owner-scoped storage allow policies exists in
--    production AS RESTRICTIVE. A restrictive policy must pass for EVERY
--    row, so an upload to the tax-documents bucket is denied unless it
--    simultaneously satisfies the avatars policy (bucket = 'avatars'),
--    the program-holder policy (bucket = 'program-holder-documents') and
--    the shop policy (bucket = 'shop-onboarding') — impossible. Every
--    client-side storage upload under a user JWT is denied the same way
--    ("new row violates row-level security policy"); only service-role
--    uploads, which bypass RLS, still work. The same family blocks
--    storage SELECT/DELETE for the tax bucket (signed-URL reads and
--    document deletes).
--
-- Fix: grant the table privileges the owner policies assume, and recreate
-- the mis-scoped policies as PERMISSIVE with their exact existing names,
-- commands, roles and expressions — restoring their evident intent. The
-- deliberate restrictive guards (communication_sms_media_server_only,
-- paris_chat_documents_server_only, tenant_hiring_documents_server_only)
-- are NOT touched.

GRANT SELECT, INSERT, DELETE ON public.tax_return_documents TO authenticated;

-- storage.objects: avatars (INSERT / UPDATE / DELETE)
DROP POLICY IF EXISTS "Users can upload their own avatar" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can upload their own avatar') THEN
CREATE POLICY "Users can upload their own avatar"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
END IF; END $dedup_guard$;

DROP POLICY IF EXISTS "Users can update their own avatar" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can update their own avatar') THEN
CREATE POLICY "Users can update their own avatar"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
END IF; END $dedup_guard$;

DROP POLICY IF EXISTS "Users can delete their own avatar" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can delete their own avatar') THEN
CREATE POLICY "Users can delete their own avatar"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
END IF; END $dedup_guard$;

-- storage.objects: program-holder documents (INSERT / SELECT)
DROP POLICY IF EXISTS "Program holders can upload own documents" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Program holders can upload own documents') THEN
CREATE POLICY "Program holders can upload own documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'program-holder-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = (SELECT auth.uid())
        AND profiles.role = 'program_holder'
    )
  );
END IF; END $dedup_guard$;

DROP POLICY IF EXISTS "Program holders can view own documents" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Program holders can view own documents') THEN
CREATE POLICY "Program holders can view own documents"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'program-holder-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
END IF; END $dedup_guard$;

-- storage.objects: shop onboarding (INSERT)
DROP POLICY IF EXISTS "Shop staff can upload documents" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Shop staff can upload documents') THEN
CREATE POLICY "Shop staff can upload documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'shop-onboarding'
    AND (SELECT auth.uid()) IN (
      SELECT profiles.id FROM public.profiles
      WHERE profiles.role = 'shop_owner'
    )
  );
END IF; END $dedup_guard$;

-- storage.objects: enrollment documents (SELECT, was TO public)
DROP POLICY IF EXISTS "Users can view own documents" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can view own documents') THEN
CREATE POLICY "Users can view own documents"
  ON storage.objects FOR SELECT
  TO public
  USING (
    bucket_id = 'enrollment-documents'
    AND (SELECT auth.uid())::text = (storage.foldername(name))[1]
  );
END IF; END $dedup_guard$;

-- storage.objects: legacy tax-documents read layout (SELECT)
DROP POLICY IF EXISTS "Users view own tax docs" ON storage.objects;
DO $dedup_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users view own tax docs') THEN
CREATE POLICY "Users view own tax docs"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'tax-documents'
    AND (storage.foldername(name))[2] = ((SELECT auth.jwt()) ->> 'email')
  );
END IF; END $dedup_guard$;
