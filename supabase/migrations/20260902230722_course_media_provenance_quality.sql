-- 20260902230722_course_media_provenance_quality: record of the migration applied to production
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
  add column if not exists media_origin text not null default 'none',
  add column if not exists media_quality_status text not null default 'unverified',
  add column if not exists media_quality_evidence jsonb not null default '{}'::jsonb,
  add column if not exists media_verified_at timestamptz;

alter table public.course_lessons drop constraint if exists course_lessons_media_origin_check;
alter table public.course_lessons add constraint course_lessons_media_origin_check
  check (media_origin in ('none', 'external_reference', 'generated', 'uploaded'));
alter table public.course_lessons drop constraint if exists course_lessons_media_quality_status_check;
alter table public.course_lessons add constraint course_lessons_media_quality_status_check
  check (media_quality_status in ('unverified', 'pending', 'approved', 'rejected'));

update public.course_lessons
set media_origin = case
      when nullif(btrim(video_url), '') is null then 'none'
      when video_url ~* '(youtube\.com|youtu\.be|vimeo\.com)' then 'external_reference'
      else 'uploaded'
    end,
    media_quality_status = 'unverified',
    media_quality_evidence = '{}'::jsonb,
    media_verified_at = null;

update public.course_lessons l
set media_origin = 'generated',
    media_quality_status = 'approved',
    media_quality_evidence = coalesce(j.quality_evidence, '{}'::jsonb),
    media_verified_at = coalesce(j.completed_at, j.updated_at, now())
from public.video_jobs j
where j.lesson_id = l.id
  and j.asset_kind = 'lesson'
  and j.status = 'complete'
  and j.review_status = 'approved'
  and nullif(btrim(j.video_url), '') is not null
  and j.video_url = l.video_url;

create index if not exists course_lessons_media_readiness_idx
  on public.course_lessons (course_id, media_origin, media_quality_status);

comment on column public.course_lessons.media_origin is
  'Source classification. External references never satisfy Course Builder generated-media readiness.';
comment on column public.course_lessons.media_quality_status is
  'Automated media quality-gate state; approved is written only after canonical AV and instructional gates pass.';
