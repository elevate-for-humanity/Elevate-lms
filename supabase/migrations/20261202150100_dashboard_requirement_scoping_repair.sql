-- Dashboard scoping repair (2026-12-02, owner-directed): a student's
-- dashboard may only carry items that belong to that student's program
-- and funding path. Two families of OPEN enrollment_requirements rows
-- were demanded of learners they never applied to:
--
--   1. The generic clinical set (background_check, drug_screen, cpr_card,
--      immunizations, physical) on beauty-trade enrollments. Migration
--      20261121171000 already set these not-required in the DEFINITIONS
--      (apprentice_document_types), but rows materialized earlier into
--      enrollment_requirements stayed 'pending' on learner dashboards
--      forever.
--   2. Funding-family rows (ITA/voucher, funding authorization, income
--      verification, eligibility) on enrollments that are not
--      workforce/agency funded, or that are paid in full. The requirement
--      materialization (20260907130000) joined on program_slug only, with
--      no funding condition.
--
-- This migration retires OPEN rows only (status 'pending'/'in_progress').
-- Completed and verified rows and all uploaded evidence are untouched —
-- no student's finished work is altered retroactively. A BEFORE INSERT
-- guard (same pattern as 20261025134121) keeps any future materialization
-- from re-creating the retired demands.

-- 1. Clinical set on beauty-trade enrollments.
UPDATE public.enrollment_requirements er
SET status = 'not_applicable', updated_at = now()
FROM public.program_enrollments pe
WHERE pe.id = er.enrollment_id
  AND er.status IN ('pending', 'in_progress')
  AND pe.program_slug IN (
    'barber-apprenticeship',
    'cosmetology-apprenticeship',
    'esthetician-apprenticeship',
    'nail-technician-apprenticeship'
  )
  AND er.requirement_type IN (
    'background_check', 'drug_screen', 'cpr_card', 'immunizations', 'physical'
  );

-- 2. Funding-family rows where agency funding does not apply: the
--    enrollment is not workforce/agency funded, or it is paid in full
--    (paid-in-full test mirrors isPaidInFull in
--    lib/billing/learner-billing-requirement.ts).
UPDATE public.enrollment_requirements er
SET status = 'not_applicable', updated_at = now()
FROM public.program_enrollments pe
WHERE pe.id = er.enrollment_id
  AND er.status IN ('pending', 'in_progress')
  AND er.requirement_type IN (
    'funding', 'wioa_funding', 'ita_funding', 'ita_voucher', 'voucher',
    'funding_authorization', 'income_verification', 'eligibility'
  )
  AND (
    NOT (
      lower(coalesce(pe.funding_source, pe.funding_pathway, '')) IN (
        'wioa', 'wrg', 'workone', 'work_one', 'jri', 'fssa', 'grant',
        'agency_funding', 'funded'
      )
      OR lower(coalesce(pe.funding_source, pe.funding_pathway, '')) ~ '^(wioa|wrg)($|[\s_-])'
    )
    OR (
      pe.balance_remaining IS NOT NULL
      AND pe.balance_remaining = 0
      AND (
        coalesce(pe.total_program_fee, 0) > 0
        OR coalesce(pe.amount_paid, 0) > 0
        OR coalesce(pe.amount_paid_cents, 0) > 0
      )
    )
    OR (
      coalesce(pe.total_program_fee, 0) > 0
      AND greatest(
        coalesce(pe.amount_paid, 0),
        coalesce(pe.amount_paid_cents, 0) / 100.0
      ) >= pe.total_program_fee
    )
  );

-- 3. BEFORE INSERT guard: a future materialization sync can never
--    re-create either retired demand.
CREATE OR REPLACE FUNCTION public.scope_retired_enrollment_requirement()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  enrollment_program_slug text;
  enrollment_funding text;
  enrollment_paid_in_full boolean;
BEGIN
  SELECT
    pe.program_slug,
    lower(coalesce(pe.funding_source, pe.funding_pathway, '')),
    (
      (
        pe.balance_remaining IS NOT NULL
        AND pe.balance_remaining = 0
        AND (
          coalesce(pe.total_program_fee, 0) > 0
          OR coalesce(pe.amount_paid, 0) > 0
          OR coalesce(pe.amount_paid_cents, 0) > 0
        )
      )
      OR (
        coalesce(pe.total_program_fee, 0) > 0
        AND greatest(
          coalesce(pe.amount_paid, 0),
          coalesce(pe.amount_paid_cents, 0) / 100.0
        ) >= pe.total_program_fee
      )
    )
  INTO enrollment_program_slug, enrollment_funding, enrollment_paid_in_full
  FROM public.program_enrollments pe
  WHERE pe.id = NEW.enrollment_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF enrollment_program_slug IN (
      'barber-apprenticeship',
      'cosmetology-apprenticeship',
      'esthetician-apprenticeship',
      'nail-technician-apprenticeship'
    )
    AND NEW.requirement_type IN (
      'background_check', 'drug_screen', 'cpr_card', 'immunizations', 'physical'
    ) THEN
    NEW.status := 'not_applicable';
    RETURN NEW;
  END IF;

  IF NEW.requirement_type IN (
      'funding', 'wioa_funding', 'ita_funding', 'ita_voucher', 'voucher',
      'funding_authorization', 'income_verification', 'eligibility'
    )
    AND (
      NOT (
        enrollment_funding IN (
          'wioa', 'wrg', 'workone', 'work_one', 'jri', 'fssa', 'grant',
          'agency_funding', 'funded'
        )
        OR enrollment_funding ~ '^(wioa|wrg)($|[\s_-])'
      )
      OR enrollment_paid_in_full
    ) THEN
    NEW.status := 'not_applicable';
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.scope_retired_enrollment_requirement() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS scope_retired_enrollment_requirement ON public.enrollment_requirements;
CREATE TRIGGER scope_retired_enrollment_requirement
BEFORE INSERT ON public.enrollment_requirements
FOR EACH ROW EXECUTE FUNCTION public.scope_retired_enrollment_requirement();

INSERT INTO public.audit_logs(action, target_type, metadata, created_at)
VALUES (
  'dashboard_requirement_scoping_repair',
  'enrollment_requirement',
  '{"reason":"Owner order 2026-12-01: students must not be held back by dashboard items that do not belong to their program or funding path","policy":"Open rows only; clinical set retired for beauty trades; funding-family retired where agency funding does not apply or enrollment is paid in full; completed/verified rows and uploaded evidence preserved"}'::jsonb,
  now()
);
