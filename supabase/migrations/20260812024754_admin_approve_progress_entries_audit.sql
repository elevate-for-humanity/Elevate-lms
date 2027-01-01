-- 20260812024754_admin_approve_progress_entries_audit: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.admin_approve_progress_entries(
  p_ids UUID[],
  p_approver_id UUID DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  v_approver_id UUID;
  v_entry public.progress_entries%ROWTYPE;
  v_after jsonb;
  v_jwt_role text := COALESCE(auth.role(), '');
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN 0;
  END IF;

  IF v_jwt_role = 'service_role' THEN
    v_approver_id := p_approver_id;
  ELSE
    IF auth.uid() IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(COALESCE(p.role::text, '')) = 'admin'
    ) THEN
      RAISE EXCEPTION 'Admin role required to approve progress entries'
        USING ERRCODE = '42501';
    END IF;
    v_approver_id := auth.uid();
  END IF;

  IF v_approver_id IS NULL THEN
    RAISE EXCEPTION 'Approver identity is required'
      USING ERRCODE = '22023';
  END IF;

  SET LOCAL session_replication_role = replica;

  FOR v_entry IN
    SELECT *
    FROM public.progress_entries
    WHERE id = ANY(p_ids)
      AND status <> 'verified'
    FOR UPDATE
  LOOP
    UPDATE public.progress_entries AS pe
    SET
      status = 'verified',
      verified_by = v_approver_id,
      verified_at = now(),
      updated_at = now()
    WHERE pe.id = v_entry.id
    RETURNING to_jsonb(pe) INTO v_after;

    INSERT INTO public.audit_logs (
      action,
      actor_id,
      target_type,
      target_id,
      metadata,
      before_state,
      after_state,
      created_at
    ) VALUES (
      'apprenticeship.progress_entry.approved',
      v_approver_id,
      'progress_entry',
      v_entry.id::text,
      jsonb_build_object(
        'apprentice_id', v_entry.apprentice_id,
        'program_id', v_entry.program_id,
        'week_ending', v_entry.week_ending,
        'hours_worked', v_entry.hours_worked
      ),
      to_jsonb(v_entry),
      v_after,
      now()
    );

    v_count := v_count + 1;
  END LOOP;

  RESET session_replication_role;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_approve_progress_entries(UUID[], UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_approve_progress_entries(UUID[], UUID)
  TO service_role, authenticated;

COMMENT ON FUNCTION public.admin_approve_progress_entries(UUID[], UUID) IS
  'Admin-only audited approval for apprenticeship progress_entries. Direct authenticated calls require profiles.role=admin; service-role calls must provide the authenticated Admin actor id. Approval and audit are atomic.';
