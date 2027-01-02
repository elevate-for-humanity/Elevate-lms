-- 20260913115839_allow_retry_exhausted_video_failure: record of the migration applied to production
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

alter table public.video_jobs drop constraint if exists video_jobs_failure_class_check;
alter table public.video_jobs add constraint video_jobs_failure_class_check check (failure_class is null or failure_class = any (array['transient'::text,'configuration'::text,'authorization'::text,'storage'::text,'renderer'::text,'quality'::text,'content'::text,'not_found'::text,'retry_exhausted'::text,'unknown'::text])) not valid;
alter table public.video_jobs validate constraint video_jobs_failure_class_check;
comment on constraint video_jobs_failure_class_check on public.video_jobs is 'Canonical media failure classes, including terminal retry exhaustion.';
