-- 20260822221001_harden_course_readiness_rpc: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.get_my_course_readiness(p_course_id uuid)
RETURNS TABLE (
  domain_key text,
  latest_score integer,
  passing_score integer,
  passed boolean,
  attempt_count bigint,
  last_attempt_at timestamptz
)
LANGUAGE sql
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH course_domains AS (
    SELECT DISTINCT cl.domain_key
    FROM public.course_lessons cl
    WHERE cl.course_id = p_course_id
      AND nullif(trim(cl.domain_key), '') IS NOT NULL
  ),
  ranked AS (
    SELECT
      cl.domain_key,
      cs.score,
      cs.passing_score,
      cs.passed,
      cs.created_at,
      row_number() OVER (
        PARTITION BY cl.domain_key
        ORDER BY cs.created_at DESC, cs.attempt_number DESC, cs.id DESC
      ) AS rn,
      count(*) OVER (PARTITION BY cl.domain_key) AS attempts
    FROM public.checkpoint_scores cs
    JOIN public.course_lessons cl ON cl.id = cs.lesson_id
    WHERE cs.course_id = p_course_id
      AND cs.user_id = auth.uid()
      AND nullif(trim(cl.domain_key), '') IS NOT NULL
  )
  SELECT
    d.domain_key,
    r.score AS latest_score,
    r.passing_score,
    coalesce(r.passed, false) AS passed,
    coalesce(r.attempts, 0)::bigint AS attempt_count,
    r.created_at AS last_attempt_at
  FROM course_domains d
  LEFT JOIN ranked r ON r.domain_key = d.domain_key AND r.rn = 1
  ORDER BY d.domain_key;
$function$;

REVOKE ALL ON FUNCTION public.get_my_course_readiness(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_course_readiness(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_course_readiness(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_course_readiness(uuid) TO service_role;
