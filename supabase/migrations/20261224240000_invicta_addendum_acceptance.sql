-- Invicta User Agreement Addendum — acceptance registration
-- (Elizabeth Greene, Dec 24, 2026).
--
-- The addendum (lib/invicta/addendum.ts: grades, credit ceilings,
-- automatic upgrade, business-use-requires-Enterprise, lost-work
-- disclaimer) is accepted clickwrap-style before any Invicta purchase
-- or trial, exactly like the Invicta User Agreement.
--
-- NO new table or column is required: the canonical clickwrap store
-- (public.license_agreement_acceptances) already keys acceptances by
-- (user_id, agreement_type, document_version), so the addendum is a
-- second document in the same store — agreement_type
-- 'invicta_terms_addendum', recorded WITH ITS VERSION alongside the
-- 'invicta_user_agreement' acceptance. Its RLS is the store's existing
-- RLS; nothing about the store changes.
--
-- This migration only registers the addendum as a versioned agreement,
-- mirroring the registration of 'invicta_user_agreement' in
-- 20261223210000_invicta_commerce.sql. Idempotent.

INSERT INTO public.agreement_versions (agreement_type, version, current_version, document_url)
VALUES ('invicta_terms_addendum', '1.0', '1.0', '/legal/invicta-terms-addendum')
ON CONFLICT (agreement_type, version) DO NOTHING;
