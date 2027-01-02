-- 20260901133149_expand_course_lesson_generation_lifecycle: record of the migration applied to production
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

-- Reconcile the original per-lesson generation constraint with the lifecycle
-- used by the canonical Course Factory, governance, recovery, and publish paths.
-- The 20260622 migration used ADD COLUMN IF NOT EXISTS, so it could not replace
-- the constraint installed when generation_status was first introduced.

alter table public.course_lessons
  drop constraint if exists course_lessons_generation_status_check;

alter table public.course_lessons
  add constraint course_lessons_generation_status_check
  check (
    generation_status in (
      'queued',
      'draft',
      'generating',
      'structure_seeded',
      'content_pending',
      'content_hydrated',
      'assessment_ready',
      'generated',
      'verification_ready',
      'certificate_ready',
      'approved',
      'complete',
      'completed',
      'failed_retryable',
      'published'
    )
  ) not valid;

alter table public.course_lessons
  validate constraint course_lessons_generation_status_check;

comment on column public.course_lessons.generation_status is
  'Canonical lesson production lifecycle shared by Course Factory, governance, recovery, review, and publishing.';
