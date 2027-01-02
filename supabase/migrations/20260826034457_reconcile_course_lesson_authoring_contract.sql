-- 20260826034457_reconcile_course_lesson_authoring_contract: record of the migration applied to production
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

alter table public.course_lessons
  add column if not exists status text not null default 'draft',
  add column if not exists content_json jsonb not null default '{}'::jsonb,
  add column if not exists is_published boolean not null default false;

comment on column public.course_lessons.status is
  'Canonical lesson authoring lifecycle state.';
comment on column public.course_lessons.content_json is
  'Canonical structured authored lesson experience.';
comment on column public.course_lessons.is_published is
  'Controls learner-facing lesson visibility.';
