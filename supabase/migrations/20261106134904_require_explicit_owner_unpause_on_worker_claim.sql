-- 20261106134904_require_explicit_owner_unpause_on_worker_claim: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Prevent a missing ownerPaused field from authorizing paid worker claims.
-- Preserve the existing lease, generation fencing, history and role-selection logic.
-- Deliberately fail closed if another environment has modified this function.
DO $migration$
DECLARE
  v_definition text;
  v_old text := 'AND b.profile->>''ownerPaused'' IS DISTINCT FROM ''true''';
  v_new text := 'AND b.profile->>''ownerPaused'' = ''false''';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='claim_ultimate_course_role_job'
    AND pg_get_function_identity_arguments(p.oid)='p_worker text, p_lease_seconds integer, p_role text';
  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'ULTIMATE_CLAIM_FUNCTION_NOT_FOUND';
  END IF;
  -- Safe to replay once if an authorized hotfix already recorded this guard.
  IF position(v_new IN v_definition)>0 AND position(v_old IN v_definition)=0 THEN RETURN; END IF;
  IF (length(v_definition)-length(replace(v_definition,v_old,'')))<>length(v_old)
     OR position(v_new IN v_definition)>0 THEN
    RAISE EXCEPTION 'ULTIMATE_CLAIM_FUNCTION_CHANGED_REVIEW_REQUIRED';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='claim_ultimate_course_role_job'
      AND position(v_new IN pg_get_functiondef(p.oid))>0
  ) THEN RAISE EXCEPTION 'ULTIMATE_CLAIM_UNPAUSE_GUARD_NOT_APPLIED';
  END IF;
END $migration$;
