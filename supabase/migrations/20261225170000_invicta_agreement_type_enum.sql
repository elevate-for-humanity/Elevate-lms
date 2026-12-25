-- Invicta trial/checkout agreement acceptance fix (Dec 25, 2026).
--
-- Root cause of "Your Invicta User Agreement acceptance could not be
-- recorded. The trial was not started.":
--
-- 1. The Invicta commerce migration (20261223210000) seeded the
--    agreement_versions catalog rows for 'invicta_user_agreement' and
--    'invicta_terms_addendum', but never added those values to the
--    public.agreement_type enum that
--    license_agreement_acceptances.agreement_type uses. Every Invicta
--    acceptance insert therefore failed with 22P02 (invalid input value
--    for enum agreement_type), recordAgreementAcceptance returned
--    success=false, and the start-trial / checkout routes answered 500
--    before any trial could start.
--
-- 2. The same table's role_at_signing CHECK allowed only the six
--    workforce roles (student, program_holder, employer, staff, admin,
--    workforce). The Invicta routes record the signer's real profile
--    role, falling back to 'customer' for a standalone Invicta customer
--    with no platform profile role — a value the CHECK rejected, so a
--    real outside customer would have hit a second 500 wall right
--    behind the enum. The CHECK is widened to the platform's actual
--    profile role set plus 'customer'; the legal record keeps the true
--    role at signing.
--
-- Forward-only. Applied to production and registered in
-- supabase_migrations.schema_migrations on Dec 25, 2026, ahead of this
-- file landing (the live trial flow was broken); verified end to end
-- the same day: acceptance rows recorded, trial started, 25 trial
-- credits granted to the wallet with the trial_grant ledger row.

ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'invicta_user_agreement';
ALTER TYPE public.agreement_type ADD VALUE IF NOT EXISTS 'invicta_terms_addendum';

ALTER TABLE public.license_agreement_acceptances
  DROP CONSTRAINT license_agreement_acceptances_role_at_signing_check;

ALTER TABLE public.license_agreement_acceptances
  ADD CONSTRAINT license_agreement_acceptances_role_at_signing_check
  CHECK (role_at_signing IN (
    'student', 'apprentice', 'program_holder', 'partner', 'host_shop',
    'host_shop_admin', 'employer', 'staff', 'admin', 'workforce',
    'case_manager', 'instructor', 'site_coordinator', 'delegate',
    'learner', 'customer'
  ));
