-- A legal acceptance can also be a payment addendum. Only the validated
-- signing action may advance the specific holder whose MOU was signed.
DROP TRIGGER IF EXISTS trg_sync_program_holder_mou_acceptance_v1 ON public.license_agreement_acceptances;

CREATE POLICY holder_mou_receipt_server_insert ON public.license_agreement_acceptances
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (agreement_type::text IS DISTINCT FROM 'program_holder_mou');

CREATE POLICY holder_mou_receipt_server_update ON public.license_agreement_acceptances
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (agreement_type::text IS DISTINCT FROM 'program_holder_mou')
  WITH CHECK (agreement_type::text IS DISTINCT FROM 'program_holder_mou');

CREATE POLICY holder_mou_receipt_server_delete ON public.license_agreement_acceptances
  AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (agreement_type::text IS DISTINCT FROM 'program_holder_mou');
