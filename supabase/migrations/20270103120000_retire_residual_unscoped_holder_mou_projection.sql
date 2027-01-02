-- The Dec 7, 2026 retirement (20261207070359) dropped this trigger and
-- 20261207070400 re-asserted the drop, and both versions are recorded in
-- the production ledger -- yet the trigger is live on production again:
-- it was re-created by a direct apply outside the migration ledger.
-- Re-execute the retirement through the reviewed path so the ledger and
-- the live catalog agree. Idempotent, and drops only the trigger,
-- exactly as the original retirement did.
DROP TRIGGER IF EXISTS trg_sync_program_holder_mou_acceptance_v1 ON public.license_agreement_acceptances;
