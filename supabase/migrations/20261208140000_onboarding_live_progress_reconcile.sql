-- Keep independent orientation evidence for each user, role, program and video.
-- Historical duplicates remain available under their original IDs. Only their
-- canonical row participates in upserts for that orientation scope.
ALTER TABLE public.orientation_completions
  ADD COLUMN IF NOT EXISTS duplicate_discriminator uuid;

UPDATE public.orientation_completions
SET orientation_type = CASE
  WHEN name = 'Instructor Orientation' THEN 'instructor'
  ELSE 'learner'
END
WHERE orientation_type IS NULL
  AND (name = 'Instructor Orientation' OR program_id IS NOT NULL OR video_url IS NOT NULL);

WITH ranked AS (
  SELECT
    id,
    row_number() OVER orientation_scope AS position,
    min(visited_at) OVER orientation_scope AS first_visit
  FROM public.orientation_completions
  WHERE duplicate_discriminator IS NULL
  WINDOW orientation_scope AS (
    PARTITION BY user_id, orientation_type, program_id, video_url
    ORDER BY completed_at ASC NULLS LAST, created_at ASC NULLS LAST, id
    ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
  )
)
UPDATE public.orientation_completions AS orientation
SET duplicate_discriminator = CASE WHEN ranked.position > 1 THEN orientation.id END,
    visited_at = CASE WHEN ranked.position = 1 THEN ranked.first_visit ELSE orientation.visited_at END
FROM ranked
WHERE orientation.id = ranked.id
  AND (ranked.position > 1 OR orientation.visited_at IS DISTINCT FROM ranked.first_visit);

CREATE UNIQUE INDEX IF NOT EXISTS orientation_completions_scope_unique
  ON public.orientation_completions (user_id, orientation_type, program_id, video_url, duplicate_discriminator)
  NULLS NOT DISTINCT;

-- B1. Backfill mirror flags from the authoritative stores -----------------
-- Agreements: the canonical enrollment agreement acceptance.
UPDATE public.onboarding_progress op
SET agreements_completed = true,
    agreements_completed_at = COALESCE(
      op.agreements_completed_at,
      (SELECT min(laa.accepted_at) FROM public.license_agreement_acceptances laa
        WHERE laa.user_id = op.user_id AND laa.agreement_type = 'enrollment')
    ),
    updated_at = now()
WHERE op.agreements_completed = false
  AND EXISTS (SELECT 1 FROM public.license_agreement_acceptances laa
              WHERE laa.user_id = op.user_id AND laa.agreement_type = 'enrollment');

-- Handbook: the acknowledgment table, the handbook agreement acceptance,
-- or the profile timestamp.
UPDATE public.onboarding_progress op
SET handbook_acknowledged = true,
    handbook_acknowledged_at = COALESCE(
      op.handbook_acknowledged_at,
      (SELECT min(ha.acknowledged_at) FROM public.handbook_acknowledgments ha WHERE ha.user_id = op.user_id),
      (SELECT min(laa.accepted_at) FROM public.license_agreement_acceptances laa
        WHERE laa.user_id = op.user_id AND laa.agreement_type = 'handbook'),
      (SELECT p.handbook_acknowledged_at FROM public.profiles p WHERE p.id = op.user_id)
    ),
    updated_at = now()
WHERE op.handbook_acknowledged = false
  AND (
    EXISTS (SELECT 1 FROM public.handbook_acknowledgments ha WHERE ha.user_id = op.user_id)
    OR EXISTS (SELECT 1 FROM public.license_agreement_acceptances laa
               WHERE laa.user_id = op.user_id AND laa.agreement_type = 'handbook')
    OR EXISTS (SELECT 1 FROM public.profiles p
               WHERE p.id = op.user_id AND p.handbook_acknowledged_at IS NOT NULL)
  );

-- B2. Recompute the rollup; repair derived fields that contradict flags ---
-- current_step is always derived. step may not claim 'complete' while a
-- core step is open: it falls back to the first incomplete step. status /
-- is_complete / completed stay sticky (upgrade-only), as in 20261207160000.
UPDATE public.onboarding_progress op
SET is_complete = COALESCE(op.is_complete, false) OR all_five.done,
    completed = COALESCE(op.completed, false) OR all_five.done,
    current_step = all_five.done_count,
    status = CASE WHEN all_five.done THEN 'completed'::public.onboarding_status ELSE op.status END,
    completed_at = CASE
      WHEN all_five.done OR COALESCE(op.is_complete, false)
        THEN COALESCE(op.completed_at, all_five.latest_at, now())
      ELSE op.completed_at
    END,
    step = CASE
      WHEN all_five.done THEN 'complete'
      WHEN op.step = 'complete' THEN all_five.next_step
      ELSE op.step
    END,
    updated_at = now()
FROM (
  SELECT
    id,
    (COALESCE(profile_completed, false) AND COALESCE(agreements_completed, false)
     AND COALESCE(handbook_acknowledged, false) AND COALESCE(documents_uploaded, false)
     AND COALESCE(orientation_completed, false)) AS done,
    (COALESCE(profile_completed, false)::int + COALESCE(agreements_completed, false)::int
     + COALESCE(handbook_acknowledged, false)::int + COALESCE(documents_uploaded, false)::int
     + COALESCE(orientation_completed, false)::int) AS done_count,
    greatest(profile_completed_at, agreements_completed_at, handbook_acknowledged_at,
             documents_uploaded_at, orientation_completed_at) AS latest_at,
    CASE
      WHEN NOT COALESCE(profile_completed, false) THEN 'profile'
      WHEN NOT COALESCE(agreements_completed, false) THEN 'agreements'
      WHEN NOT COALESCE(handbook_acknowledged, false) THEN 'handbook'
      WHEN NOT COALESCE(documents_uploaded, false) THEN 'documents'
      WHEN NOT COALESCE(orientation_completed, false) THEN 'orientation'
      ELSE 'complete'
    END AS next_step
  FROM public.onboarding_progress
) all_five
WHERE op.id = all_five.id
  AND (
    op.current_step IS DISTINCT FROM all_five.done_count
    OR (all_five.done AND op.step IS DISTINCT FROM 'complete')
    OR (NOT all_five.done AND op.step = 'complete')
    OR (all_five.done AND op.status <> 'completed'::public.onboarding_status)
    OR op.is_complete IS DISTINCT FROM (COALESCE(op.is_complete, false) OR all_five.done)
  );
