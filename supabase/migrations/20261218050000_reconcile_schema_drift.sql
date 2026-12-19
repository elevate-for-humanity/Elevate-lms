-- Reconcile schema drift between the repo migrations and the live
-- production database (2026-12-18).
--
-- Three migrations were hand-patched directly in production after
-- their repo statements failed against the pre-existing live schema:
--
--   20261217140000  ALTER TABLE public.enrollments ENABLE ROW LEVEL
--                   SECURITY — refused: production enrollments is a
--                   VIEW (relkind 'v', 14 columns), not a table.
--   20261216010600  CREATE INDEX on tax_return_events(tax_return_id)
--                   — failed: the pre-existing live table had no
--                   tax_return_id column (it carries return_id /
--                   actor_user_id / event_data / detail / user_id).
--   20261216010100  CREATE POLICY on portfolio_projects — failed: the
--                   pre-existing live table had no user_id column (it
--                   carries name / status; user_id, title and
--                   project_url were added by the hand patch).
--
-- The three repo files now carry the same corrections inline. This
-- migration re-applies those corrections defensively so any database
-- that reached the live state by a different path converges to the
-- same schema. Every statement is idempotent: on the already-patched
-- production database each one is a no-op, and on a fresh rebuild
-- from the repo (where the corrected migrations already produced
-- this state) each one is a no-op as well. Nothing here drops or
-- rewrites data.

-- 1. enrollments RLS — only when enrollments is a real table.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'enrollments'
      AND c.relkind = 'r'
  ) THEN
    ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;

-- 2. tax_return_events.tax_return_id must exist before its index.
ALTER TABLE public.tax_return_events
  ADD COLUMN IF NOT EXISTS tax_return_id uuid
  REFERENCES public.tax_returns(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS tax_return_events_return_idx
  ON public.tax_return_events (tax_return_id, created_at DESC);

-- 3. portfolio_projects columns the own-row policy references.
ALTER TABLE public.portfolio_projects
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS project_url text;

ALTER TABLE public.portfolio_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shell_portfolio_projects_own ON public.portfolio_projects;
CREATE POLICY shell_portfolio_projects_own ON public.portfolio_projects
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
