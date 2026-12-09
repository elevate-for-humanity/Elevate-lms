-- Preserve all existing receipts; reserve this agreement type for the
-- server-side workflow that verifies the approved, versioned document.
-- Restrictive policies compose with the ordinary self-service agreements
-- policies without affecting those other agreement types.
CREATE POLICY instructor_curriculum_signature_server_insert
  ON public.license_agreement_acceptances AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (agreement_type::text IS DISTINCT FROM 'instructor_curriculum_ip');

CREATE POLICY instructor_curriculum_signature_server_update
  ON public.license_agreement_acceptances AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (agreement_type::text IS DISTINCT FROM 'instructor_curriculum_ip')
  WITH CHECK (agreement_type::text IS DISTINCT FROM 'instructor_curriculum_ip');

CREATE POLICY instructor_curriculum_signature_receipt_delete
  ON public.license_agreement_acceptances AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (agreement_type::text IS DISTINCT FROM 'instructor_curriculum_ip');
