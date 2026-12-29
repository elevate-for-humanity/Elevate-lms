-- 20261102112707_count_published_supplementary_lessons: record of the migration applied to production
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

-- Include separately authored published assessments in the learner lesson count.
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE source text;
BEGIN
 source:=pg_get_functiondef('public.commit_ultimate_publication_core(jsonb,jsonb,uuid,uuid,jsonb)'::regprocedure);
 IF position('version=v_version,total_lessons=v_expected,updated_at' in source)>0 THEN
  source:=replace(source,'version=v_version,total_lessons=v_expected,updated_at','version=v_version,total_lessons=(SELECT count(*) FROM public.course_lessons counted WHERE counted.course_id=v_course_id AND counted.status=''published'' AND counted.is_published=true AND coalesce(counted.is_required,true)),updated_at');
  EXECUTE source;
 ELSIF position('counted.course_id=v_course_id' in source)=0 THEN
  RAISE EXCEPTION 'ULTIMATE_PUBLICATION_COUNT_CONTRACT_CHANGED';
 END IF;
END $migration$;
