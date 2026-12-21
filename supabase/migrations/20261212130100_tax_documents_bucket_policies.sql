-- Private tax-documents storage bucket + owner-scoped policies.
--
-- MUST BE APPLIED MANUALLY via Supabase Dashboard -> SQL Editor if the
-- migration runner lacks storage ownership (same constraint documented in
-- 20260417000013_documents_bucket_policies.sql). Idempotent; safe to re-run.
--
-- Object paths are <userId>/<returnId>/<documentId>-<name>.<ext>, so the
-- first folder segment scopes every object to its owner. No public access,
-- no admin read policy: tax documents are the taxpayer's alone in this
-- workspace. Downloads go through 60-second signed URLs minted by
-- /api/tax/returns/documents after an ownership check.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'tax-documents',
  'tax-documents',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Taxpayers can upload own tax documents" ON storage.objects;
CREATE POLICY "Taxpayers can upload own tax documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'tax-documents'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Taxpayers can read own tax documents" ON storage.objects;
CREATE POLICY "Taxpayers can read own tax documents"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'tax-documents'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Taxpayers can delete own tax documents" ON storage.objects;
CREATE POLICY "Taxpayers can delete own tax documents"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'tax-documents'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
