-- 20260808173517_unify_organization_navigation: record of the migration applied to production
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

INSERT INTO public.platform_settings (key, value, updated_at, updated_by, is_secret, is_active)
VALUES ('ADMIN_NAV_SECTIONS_JSON', $$[
{"label":"Home","href":"/dashboard","items":[{"label":"Dashboard","href":"/dashboard"},{"label":"Students","href":"/students"},{"label":"Applications","href":"/applications"},{"label":"Enrollments","href":"/enrollments"},{"label":"Notifications","href":"/notifications"}]},
{"label":"CRM","href":"/crm","items":[{"label":"CRM Overview","href":"/crm"},{"label":"Leads","href":"/crm/leads"},{"label":"Contacts","href":"/crm/contacts"},{"label":"Deals","href":"/crm/deals"},{"label":"Campaigns","href":"/crm/campaigns"},{"label":"Follow-Ups","href":"/crm/follow-ups"}]},
{"label":"Community","href":"/community","items":[{"label":"Community Operations","href":"/community"},{"label":"Inbox","href":"/inbox"},{"label":"Live Chat","href":"/live-chat"},{"label":"Announcements","href":"/instructor/announcements"}]},
{"label":"Courses","href":"/courses","items":[{"label":"All Courses","href":"/courses"},{"label":"Programs","href":"/programs"},{"label":"Course Builder","href":"/admin/course-builder"},{"label":"Instructors","href":"/instructors"},{"label":"Certificates","href":"/certificates"},{"label":"Credentials","href":"/credentials"}]},
{"label":"Website","href":"/admin/website-editor","items":[{"label":"Website Editor","href":"/admin/website-editor"},{"label":"Content","href":"/content"},{"label":"Blog","href":"/blog"},{"label":"Store","href":"/store"}]},
{"label":"Automations","href":"/studio/workflows","items":[{"label":"Workflows","href":"/studio/workflows"},{"label":"Email Marketing","href":"/email-marketing"},{"label":"System Jobs","href":"/system/jobs"},{"label":"Webhooks","href":"/system/webhooks"},{"label":"Integrations","href":"/integrations"}]},
{"label":"AI Team","href":"/ai-team","items":[{"label":"AI Team","href":"/ai-team"},{"label":"Intelligence","href":"/intelligence"},{"label":"Completion Forecast","href":"/intelligence/forecast"}]},
{"label":"Reports","href":"/reports","items":[{"label":"Reports","href":"/reports"},{"label":"Analytics","href":"/analytics"},{"label":"Engagement","href":"/analytics/engagement"},{"label":"Learning","href":"/analytics/learning"},{"label":"Revenue","href":"/analytics/revenue"},{"label":"System Health","href":"/system-health"}]},
{"label":"Modules","href":"/funding","items":[{"label":"Workforce / WIOA","href":"/wioa"},{"label":"Funding","href":"/funding"},{"label":"Apprenticeship","href":"/apprenticeships"},{"label":"Testing Center","href":"/testing-center"},{"label":"Compliance","href":"/compliance"},{"label":"Employers","href":"/employers"},{"label":"Program Holders","href":"/program-holders"},{"label":"Dev Studio","href":"/admin/studio"},{"label":"Settings","href":"/settings"}]}
]$$, now(), NULL, false, true)
ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now(),is_secret=false,is_active=true;
