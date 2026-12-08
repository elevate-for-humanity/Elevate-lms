-- Dec 8, 2026 (onboarding live-progress fix):
--
-- PART A — orientation_completions: the marketing learner orientation
-- action (and the instructor route) upsert with onConflict 'user_id',
-- but the table had NO unique constraint on user_id — only the PK on id
-- and the FK on user_id (verified against the live schema Dec 8, 2026).
-- Every such upsert failed with "there is no unique or exclusion
-- constraint matching the ON CONFLICT specification". In the marketing
-- action the failure landed AFTER the profiles and onboarding_progress
-- writes in the same Promise.all had committed, leaving both mirror
-- stores claiming an orientation with no evidence row behind it
-- (Kimberly Pritchett, Dec 8, 13:42:59Z). This part folds any duplicate
-- rows per user into one keeper row and adds the unique index the
-- upserts require.
--
-- PART B — onboarding_progress: heal signings recorded after the
-- 20261207160000 (#3194) reconciliation (the canonical agreement recorder
-- wrote only license_agreement_acceptances and never stamped the mirror
-- flags until this fix) and repair derived fields that contradict the
-- step flags (a row sat at step='complete', current_step=5 with
-- orientation open and status='in_progress'). Flags only ever flip
-- false -> true; completion stays sticky (upgrade-only), matching
-- 20261207160000.

-- A1. Fold duplicates per user -------------------------------------------
-- Keeper: earliest completion, then earliest row. The keeper inherits
-- the strongest evidence from its duplicates (latest completed_at is NOT
-- used — the earliest completion is the recorded one; visited_at keeps
-- the earliest visit).
WITH ranked AS (
  SELECT
    id,
    user_id,
    row_number() OVER (
      PARTITION BY user_id
      ORDER BY (completed_at IS NULL), completed_at ASC, created_at ASC, id ASC
    ) AS rn,
    max(completed_at) OVER (PARTITION BY user_id) AS any_completed_at,
    min(visited_at) OVER (PARTITION BY user_id) AS first_visited_at,
    min(created_at) OVER (PARTITION BY user_id) AS first_created_at
  FROM public.orientation_completions
  WHERE user_id IS NOT NULL
)
UPDATE public.orientation_completions oc
SET completed_at = COALESCE(oc.completed_at, r.any_completed_at),
    visited_at = COALESCE(oc.visited_at, r.first_visited_at),
    updated_at = now()
FROM ranked r
WHERE oc.id = r.id AND r.rn = 1 AND EXISTS (
  SELECT 1 FROM public.orientation_completions dup
  WHERE dup.user_id = oc.user_id AND dup.id <> oc.id
);

DELETE FROM public.orientation_completions oc
WHERE oc.user_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.orientation_completions keeper
    WHERE keeper.user_id = oc.user_id
      AND keeper.id <> oc.id
      AND (
        (keeper.completed_at IS NOT NULL AND oc.completed_at IS NULL)
        OR (keeper.completed_at IS NOT DISTINCT FROM oc.completed_at
            AND keeper.created_at <= oc.created_at AND keeper.id < oc.id)
        OR (keeper.completed_at < oc.completed_at)
      )
  );

-- A2. The unique index the upserts require --------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS orientation_completions_user_id_unique
  ON public.orientation_completions (user_id);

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
