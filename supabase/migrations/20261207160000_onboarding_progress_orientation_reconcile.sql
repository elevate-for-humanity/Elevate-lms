-- Dec 7, 2026 (onboarding checklist source fix): onboarding_progress had
-- NO orientation column, while every orientation completion action writes
-- profiles.orientation_completed. Progress-derived state (status,
-- is_complete, current_step) could therefore never reflect orientation,
-- the row's `step` column only ever named the last step touched, and
-- current_step was never written by the step-complete handler (it sat at
-- 0 while later steps verified complete — live evidence: Kimberly
-- Pritchett, orientation complete on her profile, checklist incomplete,
-- step='schedule', current_step=0).
--
-- This migration:
--   1. adds the orientation flag + timestamp to onboarding_progress;
--   2. folds any duplicate per-(user, step) rows (written by the marketing
--      orientation action's second row model) into the one canonical flag
--      row per learner;
--   3. backfills every flag from its authoritative evidence store, only
--      ever flipping false -> true (nobody is un-completed);
--   4. recomputes the rollup (is_complete / current_step / status /
--      completed_at) from the flags so stored state matches what the
--      checklists read after deploy — no manual record edits.

-- 1. Orientation columns -------------------------------------------------
ALTER TABLE public.onboarding_progress
  ADD COLUMN IF NOT EXISTS orientation_completed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS orientation_completed_at timestamptz;

-- 2. Fold duplicate rows per learner -------------------------------------
-- Keeper: the row carrying the most completed flags, then the earliest
-- created. Step-row semantics are folded in: a row with step='orientation'
-- and completed=true is orientation evidence, and likewise for the other
-- step-named rows.
WITH merged AS (
  SELECT
    user_id,
    bool_or(COALESCE(profile_completed, false))
      OR bool_or(COALESCE(completed, false) AND step = 'profile') AS profile_completed,
    min(COALESCE(profile_completed_at, CASE WHEN step = 'profile' AND COALESCE(completed, false) THEN completed_at END)) AS profile_completed_at,
    bool_or(COALESCE(agreements_completed, false))
      OR bool_or(COALESCE(completed, false) AND step = 'agreements') AS agreements_completed,
    min(COALESCE(agreements_completed_at, CASE WHEN step = 'agreements' AND COALESCE(completed, false) THEN completed_at END)) AS agreements_completed_at,
    bool_or(COALESCE(handbook_acknowledged, false))
      OR bool_or(COALESCE(completed, false) AND step = 'handbook') AS handbook_acknowledged,
    min(COALESCE(handbook_acknowledged_at, CASE WHEN step = 'handbook' AND COALESCE(completed, false) THEN completed_at END)) AS handbook_acknowledged_at,
    bool_or(COALESCE(documents_uploaded, false))
      OR bool_or(COALESCE(completed, false) AND step = 'documents') AS documents_uploaded,
    min(COALESCE(documents_uploaded_at, CASE WHEN step = 'documents' AND COALESCE(completed, false) THEN completed_at END)) AS documents_uploaded_at,
    bool_or(COALESCE(orientation_completed, false))
      OR bool_or(COALESCE(completed, false) AND step = 'orientation') AS orientation_completed,
    min(COALESCE(orientation_completed_at, CASE WHEN step = 'orientation' AND COALESCE(completed, false) THEN completed_at END)) AS orientation_completed_at
  FROM public.onboarding_progress
  GROUP BY user_id
  HAVING count(*) > 1
),
keeper AS (
  SELECT DISTINCT ON (op.user_id) op.user_id, op.id AS keeper_id
  FROM public.onboarding_progress op
  JOIN merged m ON m.user_id = op.user_id
  ORDER BY op.user_id,
    (COALESCE(op.profile_completed, false)::int
     + COALESCE(op.agreements_completed, false)::int
     + COALESCE(op.handbook_acknowledged, false)::int
     + COALESCE(op.documents_uploaded, false)::int
     + COALESCE(op.orientation_completed, false)::int) DESC,
    op.created_at ASC
)
UPDATE public.onboarding_progress op
SET profile_completed = m.profile_completed,
    profile_completed_at = COALESCE(op.profile_completed_at, m.profile_completed_at),
    agreements_completed = m.agreements_completed,
    agreements_completed_at = COALESCE(op.agreements_completed_at, m.agreements_completed_at),
    handbook_acknowledged = m.handbook_acknowledged,
    handbook_acknowledged_at = COALESCE(op.handbook_acknowledged_at, m.handbook_acknowledged_at),
    documents_uploaded = m.documents_uploaded,
    documents_uploaded_at = COALESCE(op.documents_uploaded_at, m.documents_uploaded_at),
    orientation_completed = m.orientation_completed,
    orientation_completed_at = COALESCE(op.orientation_completed_at, m.orientation_completed_at),
    updated_at = now()
FROM merged m
JOIN keeper k ON k.user_id = m.user_id
WHERE op.id = k.keeper_id;

DELETE FROM public.onboarding_progress op
WHERE EXISTS (
  SELECT 1
  FROM public.onboarding_progress other
  WHERE other.user_id = op.user_id
    AND other.id <> op.id
)
AND op.id NOT IN (
  SELECT DISTINCT ON (user_id) id
  FROM public.onboarding_progress
  ORDER BY user_id,
    (COALESCE(profile_completed, false)::int
     + COALESCE(agreements_completed, false)::int
     + COALESCE(handbook_acknowledged, false)::int
     + COALESCE(documents_uploaded, false)::int
     + COALESCE(orientation_completed, false)::int) DESC,
    created_at ASC
);

-- 3. Backfill flags from the authoritative evidence stores ---------------
-- Orientation: profiles flag (written by every orientation action),
-- orientation_completions (program video flow), enrollment timestamp.
UPDATE public.onboarding_progress op
SET orientation_completed = true,
    orientation_completed_at = COALESCE(
      op.orientation_completed_at,
      p.orientation_completed_at,
      (SELECT min(oc.completed_at) FROM public.orientation_completions oc WHERE oc.user_id = op.user_id),
      (SELECT min(pe.orientation_completed_at) FROM public.program_enrollments pe
        WHERE (pe.user_id = op.user_id OR pe.student_id = op.user_id)
          AND pe.orientation_completed_at IS NOT NULL)
    ),
    updated_at = now()
FROM public.profiles p
WHERE p.id = op.user_id
  AND op.orientation_completed = false
  AND (
    COALESCE(p.orientation_completed, false) = true
    OR EXISTS (SELECT 1 FROM public.orientation_completions oc WHERE oc.user_id = op.user_id)
    OR EXISTS (SELECT 1 FROM public.program_enrollments pe
               WHERE (pe.user_id = op.user_id OR pe.student_id = op.user_id)
                 AND pe.orientation_completed_at IS NOT NULL)
  );

-- Profile: the profile record itself is the evidence (name + phone present).
UPDATE public.onboarding_progress op
SET profile_completed = true,
    updated_at = now()
FROM public.profiles p
WHERE p.id = op.user_id
  AND op.profile_completed = false
  AND p.full_name IS NOT NULL AND p.full_name <> ''
  AND p.phone IS NOT NULL AND p.phone <> '';

-- Handbook: the acknowledgment table (marketing/compliance flow), the
-- handbook agreement acceptance (LMS signing flow), or the profile
-- timestamp the step-complete handler writes.
UPDATE public.onboarding_progress op
SET handbook_acknowledged = true,
    handbook_acknowledged_at = COALESCE(
      op.handbook_acknowledged_at,
      (SELECT min(ha.acknowledged_at) FROM public.handbook_acknowledgments ha WHERE ha.user_id = op.user_id),
      (SELECT min(laa.accepted_at) FROM public.license_agreement_acceptances laa
        WHERE laa.user_id = op.user_id AND laa.agreement_type = 'handbook'),
      p.handbook_acknowledged_at
    ),
    updated_at = now()
FROM public.profiles p
WHERE p.id = op.user_id
  AND op.handbook_acknowledged = false
  AND (
    p.handbook_acknowledged_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.handbook_acknowledgments ha WHERE ha.user_id = op.user_id)
    OR EXISTS (SELECT 1 FROM public.license_agreement_acceptances laa
               WHERE laa.user_id = op.user_id AND laa.agreement_type = 'handbook')
  );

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

-- 4. Recompute the rollup from the flags ---------------------------------
-- Completion is sticky: is_complete / status / completed_at are only ever
-- upgraded here, never downgraded — a learner already marked complete
-- keeps that state even if one flag's evidence lives in a store this
-- backfill cannot see. current_step is always derived from the flags.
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
      WHEN op.step IS NULL AND all_five.done THEN 'complete'
      WHEN op.step IS NULL THEN all_five.next_step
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
    op.is_complete IS DISTINCT FROM (COALESCE(op.is_complete, false) OR all_five.done)
    OR op.current_step IS DISTINCT FROM all_five.done_count
    OR (all_five.done AND op.status <> 'completed'::public.onboarding_status)
    OR ((all_five.done OR COALESCE(op.is_complete, false)) AND op.completed_at IS NULL)
    OR op.step IS NULL
  );
