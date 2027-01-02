-- 20260922200613_repair_student_dashboard_access_and_email_sync_20260922: record of the migration applied to production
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


CREATE OR REPLACE FUNCTION public.communication_email_sync_user_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF TG_TABLE_NAME = 'profiles' THEN
      v_user_id := OLD.id;
    ELSE
      v_user_id := OLD.user_id;
    END IF;
    PERFORM public.communication_email_provision_user(v_user_id);
    RETURN OLD;
  END IF;

  IF TG_TABLE_NAME = 'profiles' THEN
    v_user_id := NEW.id;
  ELSE
    v_user_id := NEW.user_id;
  END IF;

  PERFORM public.communication_email_provision_user(v_user_id);

  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME <> 'profiles' THEN
    IF OLD.user_id IS DISTINCT FROM NEW.user_id THEN
      PERFORM public.communication_email_provision_user(OLD.user_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.communication_email_sync_user_trigger() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.communication_email_sync_user_trigger() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.check_enrollment_access_internal(
  p_user_id uuid,
  p_program_slug text DEFAULT NULL::text
)
RETURNS TABLE(
  can_access_portal boolean,
  can_track_hours boolean,
  can_access_milady boolean,
  enrollment_status text,
  message text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $function$
DECLARE
  v_enrollment RECORD;
BEGIN
  SELECT e.status, e.agreement_signed
  INTO v_enrollment
  FROM public.program_enrollments e
  WHERE (e.user_id = p_user_id OR e.student_id = p_user_id)
    AND (p_program_slug IS NULL OR e.program_slug = p_program_slug)
  ORDER BY e.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      false, false, false,
      NULL::text,
      'No enrollment found. Please apply first.'::text;
    RETURN;
  END IF;

  CASE v_enrollment.status
    WHEN 'active' THEN
      RETURN QUERY SELECT
        true,
        true,
        COALESCE(v_enrollment.agreement_signed, false),
        v_enrollment.status::text,
        CASE
          WHEN v_enrollment.agreement_signed THEN 'Full access granted.'
          ELSE 'Dashboard access granted. Sign the apprenticeship agreement to unlock restricted training materials.'
        END::text;
    WHEN 'enrolled_pending_approval' THEN
      RETURN QUERY SELECT
        false, false, false,
        v_enrollment.status::text,
        'Payment received. Waiting for approval and shop assignment.'::text;
    WHEN 'applied' THEN
      RETURN QUERY SELECT
        false, false, false,
        v_enrollment.status::text,
        'Application submitted. Complete payment to continue.'::text;
    WHEN 'paused' THEN
      RETURN QUERY SELECT
        false, false, false,
        v_enrollment.status::text,
        'Enrollment paused. Contact support to resolve.'::text;
    ELSE
      RETURN QUERY SELECT
        false, false, false,
        v_enrollment.status::text,
        'Enrollment not active.'::text;
  END CASE;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_enrollment_access_internal(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_enrollment_access_internal(uuid, text) TO postgres, service_role;

CREATE OR REPLACE FUNCTION rpc_private.get_student_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $function$
  SELECT jsonb_build_object(
    'enrollments',
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'enrollment_id', e.id,
              'program_slug', e.program_slug,
              'status', e.status,
              'enrollment_state', e.enrollment_state,
              'next_action_label', e.next_required_action,
              'next_action_href', '/programs/' || e.program_slug || '/' ||
                CASE e.enrollment_state
                  WHEN 'orientation' THEN 'orientation'
                  WHEN 'documents' THEN 'documents'
                  WHEN 'payment' THEN 'payment'
                  ELSE 'dashboard'
                END,
              'created_at', e.created_at
            )
            ORDER BY e.created_at DESC
          )
          FROM public.program_enrollments e
          WHERE (e.user_id = (SELECT auth.uid()) OR e.student_id = (SELECT auth.uid()))
            AND e.status IN ('active', 'pending')
        ),
        '[]'::jsonb
      ),
    'hours',
      COALESCE(
        (
          SELECT jsonb_agg(x)
          FROM (
            SELECT
              e.id AS enrollment_id,
              e.program_slug,
              COALESCE(SUM(h.hours) FILTER (WHERE h.verified = true), 0) AS verified_hours,
              COALESCE(SUM(h.hours) FILTER (WHERE h.verified = false), 0) AS pending_hours
            FROM public.program_enrollments e
            LEFT JOIN public.student_hours h ON h.enrollment_id = e.id
            WHERE (e.user_id = (SELECT auth.uid()) OR e.student_id = (SELECT auth.uid()))
              AND e.status = 'active'
            GROUP BY e.id, e.program_slug
          ) x
        ),
        '[]'::jsonb
      ),
    'tasks',
      COALESCE(
        (
          SELECT jsonb_agg(x)
          FROM (
            SELECT
              st.id,
              st.student_id,
              st.status,
              st.submitted_at,
              t.id AS task_id,
              t.title,
              t.instructions,
              t.due_days
            FROM public.student_tasks st
            JOIN public.tasks t ON t.id = st.task_id
            WHERE st.student_id = (SELECT auth.uid())
            ORDER BY st.submitted_at DESC NULLS LAST
            LIMIT 50
          ) x
        ),
        '[]'::jsonb
      ),
    'announcements',
      COALESCE(
        (
          SELECT jsonb_agg(x)
          FROM (
            SELECT a.id, a.title, a.body, a.published_at
            FROM public.announcements a
            WHERE a.published = true
              AND a.audience = 'student'
            ORDER BY a.published_at DESC NULLS LAST
            LIMIT 10
          ) x
        ),
        '[]'::jsonb
      )
  );
$function$;

REVOKE ALL ON FUNCTION rpc_private.get_student_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_private.get_student_dashboard() TO postgres, service_role, authenticated;
