-- Review carefully before applying. Active DROP statements are unreferenced in repository code.
-- Referenced tables remain commented out and include the first code path.
BEGIN;
-- DROP TABLE IF EXISTS public.academic_integrity_violations CASCADE; -- referenced in repo: scripts/assess-missing-features.mjs
-- DROP TABLE IF EXISTS public.accreditation_evidence CASCADE; -- referenced in repo: apps/admin/app/accreditation/page.tsx
DROP TABLE IF EXISTS public.accreditation_records CASCADE;
DROP TABLE IF EXISTS public.accreditation_reviews CASCADE;
-- DROP TABLE IF EXISTS public.accreditation_standards CASCADE; -- referenced in repo: apps/admin/app/accreditation/page.tsx
-- DROP TABLE IF EXISTS public.accreditations CASCADE; -- referenced in repo: apps/admin/app/fssa-impact/tpp-survey/TppSurveyClient.tsx
-- DROP TABLE IF EXISTS public.admin_audit_events CASCADE; -- referenced in repo: apps/admin/app/api/admin/billing/authorizations/[id]/route.ts
-- DROP TABLE IF EXISTS public.admin_compliance_status CASCADE; -- referenced in repo: scripts/inspect-postgrest.mjs
-- DROP TABLE IF EXISTS public.affiliate_applications CASCADE; -- referenced in repo: apps/admin/app/affiliates/page.tsx
-- DROP TABLE IF EXISTS public.affiliate_payouts CASCADE; -- referenced in repo: apps/admin/app/affiliates/page.tsx
-- DROP TABLE IF EXISTS public.affiliates CASCADE; -- referenced in repo: apps/admin/app/affiliates/actions.ts
-- DROP TABLE IF EXISTS public.agreement_versions CASCADE; -- referenced in repo: lib/compliance/enforcement.ts
-- DROP TABLE IF EXISTS public.ai_audit_log CASCADE; -- referenced in repo: lib/ai/assign.ts
-- DROP TABLE IF EXISTS public.ambient_music_log CASCADE; -- referenced in repo: components/AmbientMusic.tsx
-- DROP TABLE IF EXISTS public.announcement_recipients CASCADE; -- referenced in repo: lib/communication/announcements.ts
DROP TABLE IF EXISTS public.app_screenshot_views CASCADE;
-- DROP TABLE IF EXISTS public.apprentice_hours CASCADE; -- referenced in repo: scripts/import-memoed-students.ts
-- DROP TABLE IF EXISTS public.apprentice_notifications CASCADE; -- referenced in repo: apps/admin/app/api/cron/morning-reminders/route.ts
-- DROP TABLE IF EXISTS public.apprenticeship_hours_summary CASCADE; -- referenced in repo: scripts/apply-consolidation.mjs
-- DROP TABLE IF EXISTS public.audit_logs CASCADE; -- referenced in repo: apps/admin/app/activity/page.tsx
-- DROP TABLE IF EXISTS public.captcha_attempts CASCADE; -- referenced in repo: components/security/SimpleCaptcha.tsx
-- DROP TABLE IF EXISTS public.career_applications CASCADE; -- referenced in repo: lib/ops/autonomous-ops-agent.ts
-- DROP TABLE IF EXISTS public.cobra_enrollments CASCADE; -- referenced in repo: scripts/assess-missing-features.mjs
-- DROP TABLE IF EXISTS public.course_progress CASCADE; -- referenced in repo: lib/case-file/loader.ts
-- DROP TABLE IF EXISTS public.cross_tenant_access CASCADE; -- referenced in repo: scripts/assess-missing-features.mjs
DROP TABLE IF EXISTS public.curvature_reviews CASCADE;
-- DROP TABLE IF EXISTS public.ecr_snapshots CASCADE; -- referenced in repo: lib/ecr/sync.ts
-- DROP TABLE IF EXISTS public.ecr_sync_logs CASCADE; -- referenced in repo: lib/ecr/sync.ts
-- DROP TABLE IF EXISTS public.employee_documents CASCADE; -- referenced in repo: scripts/assess-missing-features.mjs
-- DROP TABLE IF EXISTS public.employer_applications CASCADE; -- referenced in repo: apps/admin/app/employers/applications/page.tsx
-- DROP TABLE IF EXISTS public.employment_outcomes CASCADE; -- referenced in repo: apps/admin/app/api/analytics/analytics/metrics/recent-activity/route.ts
-- DROP TABLE IF EXISTS public.enrollment_module_progress CASCADE; -- referenced in repo: components/student/ExternalModuleLauncher.tsx
DROP TABLE IF EXISTS public.enrollment_payments CASCADE;
-- DROP TABLE IF EXISTS public.external_lms_enrollments CASCADE; -- referenced in repo: scripts/assess-missing-features.mjs
-- DROP TABLE IF EXISTS public.ferpa_documents CASCADE; -- referenced in repo: scripts/db-audit.ts
DROP TABLE IF EXISTS public.franchises CASCADE;
-- DROP TABLE IF EXISTS public.instructor_profiles CASCADE; -- referenced in repo: scripts/inspect-postgrest.mjs
-- DROP TABLE IF EXISTS public.jri_participants CASCADE; -- referenced in repo: apps/admin/app/api/admin/jri/participants/route.ts
DROP TABLE IF EXISTS public.learner_documents CASCADE;
-- DROP TABLE IF EXISTS public.lessons CASCADE; -- referenced in repo: playwright.config.ts
DROP TABLE IF EXISTS public.milady_access CASCADE;
DROP TABLE IF EXISTS public.milady_email_logs CASCADE;
DROP TABLE IF EXISTS public.milady_enrollments CASCADE;
DROP TABLE IF EXISTS public.milady_license_codes CASCADE;
DROP TABLE IF EXISTS public.milady_orientation_status CASCADE;
DROP TABLE IF EXISTS public.milady_provisioning_queue CASCADE;
DROP TABLE IF EXISTS public.milady_rise_enrollments CASCADE;
-- DROP TABLE IF EXISTS public.mou_documents CASCADE; -- referenced in repo: apps/admin/app/api/admin/ai-assistant/route.ts
-- DROP TABLE IF EXISTS public.notification_preferences CASCADE; -- referenced in repo: apps/admin/app/api/cron/portal-completion-reminders/route.ts
-- DROP TABLE IF EXISTS public.partner_course_enrollments CASCADE; -- referenced in repo: apps/admin/app/partner-enrollments/page.tsx
-- DROP TABLE IF EXISTS public.partner_courses CASCADE; -- referenced in repo: apps/admin/app/api/admin/completions/route.ts
DROP TABLE IF EXISTS public.partner_credentials CASCADE;
-- DROP TABLE IF EXISTS public.program_ctas CASCADE; -- referenced in repo: apps/admin/app/api/admin/programs/[programId]/builder/route.ts
-- DROP TABLE IF EXISTS public.program_holder_reports CASCADE; -- referenced in repo: apps/lms/app/api/program-holder/student-progress-reports/route.ts
-- DROP TABLE IF EXISTS public.program_media CASCADE; -- referenced in repo: lib/db/programs.ts
-- DROP TABLE IF EXISTS public.program_modules CASCADE; -- referenced in repo: apps/admin/app/api/admin/programs/[programId]/builder/route.ts
-- DROP TABLE IF EXISTS public.rag_documents CASCADE; -- referenced in repo: scripts/check-pending-migrations.ts
-- DROP TABLE IF EXISTS public.refund_advance_applications CASCADE; -- referenced in repo: scripts/db-audit.ts
DROP TABLE IF EXISTS public.reporting_completions CASCADE;
DROP TABLE IF EXISTS public.reporting_enrollments CASCADE;
DROP TABLE IF EXISTS public.reporting_progress CASCADE;
DROP TABLE IF EXISTS public.sap_records CASCADE;
-- DROP TABLE IF EXISTS public.scraper_detection_events CASCADE; -- referenced in repo: components/ScraperDetection.tsx
-- DROP TABLE IF EXISTS public.shared_documents CASCADE; -- referenced in repo: apps/lms/app/lms/(app)/collaborate/documents/page.tsx
-- DROP TABLE IF EXISTS public.shop_applications CASCADE; -- referenced in repo: apps/admin/app/shops/page.tsx
DROP TABLE IF EXISTS public.shop_reports CASCADE;
DROP TABLE IF EXISTS public.snap_outreach_log CASCADE;
-- DROP TABLE IF EXISTS public.staff_applications CASCADE; -- referenced in repo: apps/marketing/app/api/staff/apply/route.ts
-- DROP TABLE IF EXISTS public.student_credentials CASCADE; -- referenced in repo: scripts/DASHBOARD_RUN_wipe_accounts.sql
-- DROP TABLE IF EXISTS public.student_payments CASCADE; -- referenced in repo: lib/compliance/reporting-schedules.ts
-- DROP TABLE IF EXISTS public.student_progress CASCADE; -- referenced in repo: apps/lms/app/api/program-holder/student-progress-reports/route.ts
-- DROP TABLE IF EXISTS public.training_modules CASCADE; -- referenced in repo: apps/admin/app/api/staff/training/route.ts
DROP TABLE IF EXISTS public.training_progress CASCADE;
-- DROP TABLE IF EXISTS public.tuition_payments CASCADE; -- referenced in repo: scripts/quality-gates.sh
-- DROP TABLE IF EXISTS public.user_preferences CASCADE; -- referenced in repo: components/lms/PreferenceSettings.tsx
COMMIT;
