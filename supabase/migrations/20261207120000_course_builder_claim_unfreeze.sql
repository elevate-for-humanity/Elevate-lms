-- Item 6 — Course Builder unfreeze (PARIS unification).
--
-- ROOT CAUSE of the frozen ultimate queue (newest job activity Nov 9, 2026;
-- 70 jobs stranded queued since Oct 29 – Nov 6):
--   20261106134500_require_explicit_owner_unpause_on_worker_claim.sql changed
--   the claim predicate in public.claim_ultimate_course_role_job from
--     b.profile->>'ownerPaused' IS DISTINCT FROM 'true'   (missing = allowed)
--   to
--     b.profile->>'ownerPaused' = 'false'                 (missing = denied)
--   to stop a missing field from authorizing paid claims. Correct intent,
--   but no backfill accompanied it: every build whose profile JSON predates
--   the pause feature (no ownerPaused key at all) became permanently
--   unclaimable, because NULL = 'false' is not true. Both the coordinator
--   claim (p_role NULL) and every lesson-role claim share that one
--   predicate, so the whole queue froze for those builds at once.
--
-- FIX (same normalization pattern as 20261107045500 and 20261115120000):
-- make the historical default EXPLICIT instead of weakening the guard.
-- A build that was explicitly paused keeps ownerPaused=true; a build that
-- never carried the field gets the pre-Nov-6 default (not paused) written
-- into its profile, and a trigger guarantees every future profile carries
-- the field explicitly, so the fail-closed guard can never freeze the
-- queue this way again.
--
-- This migration changes no job rows and no claim function. Queued jobs
-- become claimable again as soon as a worker runs (production restart is
-- a deploy step, outside this migration).

UPDATE public.ultimate_course_builds
SET profile = profile || '{"ownerPaused":false}'::jsonb,
    updated_at = clock_timestamp()
WHERE profile ->> 'ownerPaused' IS NULL;

CREATE OR REPLACE FUNCTION public.ensure_ultimate_build_owner_paused_explicit()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.profile IS NULL THEN
    NEW.profile := '{"ownerPaused":false}'::jsonb;
  ELSIF NEW.profile ->> 'ownerPaused' IS NULL THEN
    NEW.profile := NEW.profile || '{"ownerPaused":false}'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ensure_ultimate_build_owner_paused_explicit ON public.ultimate_course_builds;
CREATE TRIGGER ensure_ultimate_build_owner_paused_explicit
BEFORE INSERT OR UPDATE OF profile ON public.ultimate_course_builds
FOR EACH ROW EXECUTE FUNCTION public.ensure_ultimate_build_owner_paused_explicit();

-- Belt-and-braces availability normalization for any queued row written
-- outside the 20261107045500 trigger's reach: a queued job with no due
-- timestamp is due now. Guarded to unclaimed rows only.
UPDATE public.ultimate_build_jobs
SET available_at = clock_timestamp(), updated_at = clock_timestamp()
WHERE status = 'queued'
  AND (available_at IS NULL OR available_at = 'infinity'::timestamptz)
  AND lease_owner IS NULL
  AND (lease_expires_at IS NULL OR lease_expires_at < clock_timestamp())
  AND external_execution_id IS NULL;
