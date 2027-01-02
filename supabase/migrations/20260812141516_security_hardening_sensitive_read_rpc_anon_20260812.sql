-- 20260812141516_security_hardening_sensitive_read_rpc_anon_20260812: record of the migration applied to production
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

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public'
      AND p.prosecdef=true
      AND has_function_privilege('anon',p.oid,'EXECUTE')
      AND p.proname = ANY(ARRAY[
        'advance_to_next_step','calculate_student_risk_status','can_access_lesson','can_publish_course','can_user_enroll',
        'check_application_access_readiness','check_audit_trigger_health','check_enrollment_access','check_license_valid','check_module_unlock',
        'check_onboarding_complete','check_onboarding_completion','check_partner_document_completion','check_user_agreements',
        'complete_onboarding_step','current_program_holder_id','decrement_slot_booked_count','evaluate_exam_eligibility',
        'evaluate_exam_eligibility_v2','evaluate_exam_readiness','expire_stale_exam_authorizations','get_active_license',
        'get_application_state','get_current_step','get_current_tenant_id','get_enrollment_next_action','get_inactive_learners',
        'get_my_organization_ids','get_next_required_action','get_partner_license_info','get_platform_owner_tenant_id',
        'get_student_dashboard','get_user_document_requirements','get_user_tenant_id','get_weekly_hours','increment_slot_booked_count',
        'is_enrollment_complete','is_ferpa_training_current','is_instructor','is_license_active','is_onboarding_complete',
        'is_platform_operator','is_platform_owner_tenant','is_platform_owner_user','is_program_completion_eligible','is_shop_staff',
        'is_staff','issue_program_completion_certificate_if_eligible','mark_step_complete','my_tenant_id','promote_to_course_lessons',
        'publish_course','reauthorize_exam_if_ready','record_application_state_event','set_audit_context','sim_readiness_score',
        'snapshot_course_version','sum_training_hours','update_geofence_state','wioa_summary_metrics'
      ])
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.fn);
  END LOOP;
END $$;
