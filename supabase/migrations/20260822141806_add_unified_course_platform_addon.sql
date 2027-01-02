-- 20260822141806_add_unified_course_platform_addon: record of the migration applied to production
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

insert into public.saas_addon_catalog (code,name,monthly_price,feature_codes,active,sort_order) values ('course-creation-learning-platform','Course Creation & Learning Platform',79.00,array['course_builder','course_factory','ai_content','lms','certificates']::text[],true,85) on conflict (code) do update set name=excluded.name, monthly_price=excluded.monthly_price, feature_codes=excluded.feature_codes, active=true, sort_order=excluded.sort_order;
