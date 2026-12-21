-- Program-holder acknowledgement dedupe + unique constraint (Dec 20, 2026).
--
-- The baseline DDL for public.program_holder_acknowledgements
-- (20260601000005_baseline_untracked_tables.sql) declares no primary key
-- and no unique constraint on (user_id, document_type), and the
-- non-handbook write path in POST /api/program-holder/acknowledgements
-- inserted without a deterministic id — so duplicate rows for the same
-- (user_id, document_type) are structurally easy to create, and they
-- exist in production (documented in apps/lms/app/program-holder/
-- layout.tsx). Duplicates break every .maybeSingle() existence read on
-- this table: PostgREST errors, the read returns no row, and a holder
-- who has signed is presented as unsigned forever (the signing loop in
-- the Dec 17, 2026 holder-build diagnosis, section 1b).
--
-- This migration:
--   1. Dedupes existing rows, keeping the EARLIEST acknowledgement per
--      (user_id, document_type) — the first recorded signature is the
--      evidence of record; later duplicates are redundant copies of the
--      same acknowledgement, not distinct records. Rows are ordered by
--      acknowledged_at, then created_at, then id for a deterministic
--      survivor.
--   2. Adds a UNIQUE index on (user_id, document_type) so a duplicate
--      can never be inserted again; the write paths now use
--      deterministic ids / conflict-tolerant inserts keyed on it.
--
-- Defensive and idempotent: the DELETE is a no-op once duplicates are
-- gone, and CREATE UNIQUE INDEX IF NOT EXISTS is a no-op on re-run.
-- Rows with a NULL user_id or document_type are left untouched: a
-- Postgres unique index treats NULLs as distinct, so they can never
-- violate the constraint, and deleting them would destroy data this
-- migration has no basis to judge.

-- Rows are matched by ctid, not id: the baseline table has no primary
-- key, so ctid is the only identifier guaranteed to address every row.
DELETE FROM public.program_holder_acknowledgements AS dup
USING (
  SELECT ctid,
         ROW_NUMBER() OVER (
           PARTITION BY user_id, document_type
           ORDER BY acknowledged_at ASC NULLS LAST,
                    created_at ASC NULLS LAST,
                    id ASC NULLS LAST
         ) AS rn
  FROM public.program_holder_acknowledgements
  WHERE user_id IS NOT NULL
    AND document_type IS NOT NULL
) AS ranked
WHERE dup.ctid = ranked.ctid
  AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS program_holder_acknowledgements_user_document_unique
  ON public.program_holder_acknowledgements (user_id, document_type);
