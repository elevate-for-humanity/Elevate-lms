-- 20260822221400_retire_program_course_map_write_authority: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.sync_canonical_program_course_authority()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.program_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.program_courses (
    program_id,
    course_id,
    is_required,
    order_index
  )
  VALUES (
    NEW.program_id,
    NEW.id,
    true,
    0
  )
  ON CONFLICT (program_id, course_id) DO NOTHING;

  UPDATE public.programs
  SET has_lms_course = true,
      lms_model = 'internal',
      delivery_model = 'internal_lms',
      updated_at = now()
  WHERE id = NEW.program_id
    AND (
      has_lms_course IS DISTINCT FROM true
      OR lms_model IS DISTINCT FROM 'internal'
      OR delivery_model IS DISTINCT FROM 'internal_lms'
    );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_canonical_program_course_authority() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_canonical_program_course_authority() FROM anon;
REVOKE ALL ON FUNCTION public.sync_canonical_program_course_authority() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.sync_canonical_program_course_authority() TO service_role;
