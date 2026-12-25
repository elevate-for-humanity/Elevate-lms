-- PARIS bounded parallel repairs (owner direction, Dec 24, 2026).
--
-- Elizabeth's directive: "PARIS is built only to run one active repair at
-- a time when it should be able to run multiple repairs at a time. So
-- what needs to change by PARIS so the slot isn't taken up."
--
-- Until now a single partial unique index enforced ONE active repair
-- across the whole ledger:
--   paris_code_repairs_one_active on public.paris_code_repairs ((true))
--   where status in ('dispatched','patching','validating','deploying',
--   'verifying')
-- (20261014213500_paris_code_repair.sql). Any second admission died on a
-- raw PostgreSQL 23505 naming that index — proven live on Dec 24, 2026,
-- when the owner-directed proof dispatch of repair 1974ca0c was rejected
-- at prepare because an unrelated gated repair had been auto-advanced
-- into the slot (run 51713678887).
--
-- This migration replaces the global slot with the exclusivity the slot
-- was actually protecting — no two active repairs on the SAME target:
--   * a repair's target in this schema is its source job (a Course
--     Builder job can have several ledger generations over its life,
--     under generation-scoped fingerprints, so the table-level
--     fingerprint uniqueness does not stop two generations of one source
--     being active together — this index does);
--   * every other target identity (deployment run, incident, goal) is
--     already unique per row via the fingerprint UNIQUE constraint, so
--     no second index is needed for them.
-- The bounded global cap (default 3 concurrent active repairs,
-- PARIS_MAX_CONCURRENT_REPAIRS) is enforced in the admission paths —
-- the monitor claim and prepareParisRepair — through
-- maxConcurrentParisRepairs / countActiveRepairs, with the pre-claim
-- recheck the claim has always carried. A count is not expressible as a
-- unique index; the per-target index below is the database-level
-- guarantee, the cap is the machinery's admission contract.
--
-- Idempotent against the live schema verified Dec 24, 2026 (the dropped
-- index exists with exactly the name and definition above; no
-- per-source index exists yet).
--
-- Rollback: drop index if exists
-- public.paris_code_repairs_one_active_per_source; then recreate the
-- original index verbatim from 20261014213500_paris_code_repair.sql.
-- Rollback requires the active set drained to at most one row first —
-- the recreated index fails to build while two repairs are active.

drop index if exists public.paris_code_repairs_one_active;

create unique index if not exists paris_code_repairs_one_active_per_source
  on public.paris_code_repairs (source_job_id)
  where status in ('dispatched','patching','validating','deploying','verifying')
    and source_job_id is not null;
