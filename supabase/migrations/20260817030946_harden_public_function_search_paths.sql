-- 20260817030946_harden_public_function_search_paths: record of the migration applied to production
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
DECLARE target regprocedure;
BEGIN
 FOR target IN
  SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname=ANY(ARRAY[
'update_workone_survey_updated_at','auto_assign_hvac_to_program_holder','can_publish_program','compute_priority_score','decrement_slot_on_cancel','enforce_funding_state_consistency','enqueue_automation_actions','fn_enrollment_voucher_payout','get_accreditation_readiness_summary','get_user_tenant_id','has_passed_checkpoint','match_lessons','next_module_is_unlocked','pca_set_updated_at','prevent_attestation_mutation','prevent_audit_ddl_events_mutation','prevent_evidence_key_overwrite','prevent_locked_hour_entry_delete','prevent_locked_hour_entry_update','prevent_null_program_id','propagate_workflow_tenant_id','set_emp_onboard_progress_updated_at','set_exam_booking_leads_updated_at','set_payment_transactions_updated_at','set_ph_reports_updated_at','set_updated_at','set_updated_at_fssa','set_video_jobs_updated_at','set_program_pricing_updated_at','sync_apprentice_site_aliases','sync_certificate_issued_at','sync_course_published_status','sync_phc_credential_id','sync_phc_program_id','sync_referral_acknowledgment','trg_assign_student_number','trg_remove_program_catalog','update_eligibility_review_timestamp','update_school_applications_updated_at','update_mou_templates_updated_at','update_updated_at','update_updated_at_column','automation_in_cooldown','cleanup_expired_ai_memory','decrement_slot_booked_count','generate_student_number','is_super_admin','refresh_admin_priority_queue','refresh_priority_score','prevent_terminal_workflow_run_mutation','schedule_fssa_followups','sfc_leads_set_updated_at','sfc_set_tracking_id','trg_warn_missing_certification_pathway','trg_sync_enrollment_from_profile','update_studio_conversations_updated_at','update_ai_tasks_updated_at','prevent_audit_log_mutation','check_partner_document_completion','update_curriculum_updated_at','check_trial_expiration','ev2_audit_trigger','update_ev2_timestamp']::name[])
 LOOP EXECUTE format('ALTER FUNCTION %s SET search_path = pg_catalog, public, extensions',target); END LOOP;
END $$;
DROP TABLE IF EXISTS public.test_user_id;
