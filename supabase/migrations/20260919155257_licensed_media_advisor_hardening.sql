-- 20260919155257_licensed_media_advisor_hardening: record of the migration applied to production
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

create index if not exists course_lesson_media_matches_entitlement_idx
  on public.course_lesson_media_matches (entitlement_id);
create index if not exists course_lesson_media_matches_media_asset_idx
  on public.course_lesson_media_matches (media_asset_id) where media_asset_id is not null;
create index if not exists course_lesson_media_matches_course_video_idx
  on public.course_lesson_media_matches (course_video_id) where course_video_id is not null;
create index if not exists course_lesson_media_matches_approved_by_idx
  on public.course_lesson_media_matches (approved_by) where approved_by is not null;
create index if not exists licensed_media_entitlements_created_by_idx
  on public.licensed_media_entitlements (created_by) where created_by is not null;

create policy licensed_media_entitlements_service_role_all
  on public.licensed_media_entitlements for all to service_role
  using (true) with check (true);
create policy course_lesson_media_matches_service_role_all
  on public.course_lesson_media_matches for all to service_role
  using (true) with check (true);
