-- Both supported signing actions update the specific holder after recording a signature.
-- Retire the user-wide projection before deploying the receipt-aware writer.
DROP TRIGGER IF EXISTS trg_sync_program_holder_mou_acceptance_v1 ON public.license_agreement_acceptances;
