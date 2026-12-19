-- Fix applicant uniqueness so CLOSED records never block re-applying
-- (Dec 18, 2026).
--
-- Production still carries the original partial index from
-- 20260621000001, which excludes only 'rejected' and 'waitlisted':
--   CREATE UNIQUE INDEX unique_applicant_per_program
--     ON public.applications (normalized_email, program_id)
--     WHERE program_id IS NOT NULL AND status NOT IN ('rejected','waitlisted')
-- The follow-up migration 20261121160000 (which added 'withdrawn' and
-- 'duplicate' to the exclusion) never landed in production — verified
-- against pg_indexes on 2026-12-18 — so an applicant whose earlier
-- application was withdrawn still hit "An application already exists
-- for this program" on resubmission (live E2E, Dec 18, 2026).
--
-- This migration restates the intended definition idempotently. The new
-- predicate excludes a SUPERSET of the old one, so the constrained row
-- set only shrinks: existing data cannot violate the new index.
DROP INDEX IF EXISTS public.unique_applicant_per_program;

CREATE UNIQUE INDEX unique_applicant_per_program
  ON public.applications (normalized_email, program_id)
  WHERE program_id IS NOT NULL
    AND status NOT IN ('rejected', 'waitlisted', 'withdrawn', 'duplicate');
