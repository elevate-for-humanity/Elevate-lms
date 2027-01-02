-- Make learner-facing media provenance and automated approval explicit.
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

-- Replay guard (2027-01-02): on the production-shaped database two
-- later contracts guard course_lessons media state and reject this
-- reset for the rows in their scope:
--   * trg_enforce_credential_lesson_media_completion (20260925095800)
--     raises CREDENTIAL_LESSON_MEDIA_NOT_APPROVED when a
--     credential-track lesson in a completion state is set to a
--     non-approved media state;
--   * enforce_unified_lesson_completion_trigger raises 23514 when an
--     AI-generated lesson in a completion state loses its approved
--     canonical-video state.
-- This reset predates both contracts (the applied twin 20260902230722
-- ran it before they existed), so rows inside either trigger's scope
-- are now excluded -- each exclusion active only when its trigger is
-- present; where a trigger is absent (a fresh replay at this file's
-- position) the UPDATE applies to every row exactly as authored. The
-- excluded rows keep the approved media state the contract machinery
-- maintains for them.
update public.course_lessons
set media_origin = case
      when nullif(btrim(video_url), '') is null then 'none'
      when video_url ~* '(youtube\.com|youtu\.be|vimeo\.com)' then 'external_reference'
      else 'uploaded'
    end,
    media_quality_status = 'unverified',
    media_quality_evidence = '{}'::jsonb,
    media_verified_at = null
where (
  not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.course_lessons'::regclass
      and tgname = 'trg_enforce_credential_lesson_media_completion'
      and not tgisinternal
  )
  or not (
    exists (
      select 1 from public.courses c
      where c.id = course_lessons.course_id
        and c.compliance_profile_key is not null
        and c.compliance_profile_key <> 'internal_basic'
    )
    and not (status = 'archived' and is_published is distinct from true and approved is distinct from true)
    and not (course_id = '9ca9fb50-7119-46ea-ab81-9b0193c29c31'::uuid and status = 'draft' and approved is distinct from true and is_published is distinct from true)
    and (generation_status in ('generated', 'verification_ready', 'certificate_ready', 'approved', 'complete', 'completed', 'published') or approved = true or is_published = true or status = 'published')
  )
)
and (
  not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.course_lessons'::regclass
      and tgname = 'enforce_unified_lesson_completion_trigger'
      and not tgisinternal
  )
  or not (
    coalesce(ai_generated, false)
    and generation_status in ('approved', 'complete', 'completed', 'published')
  )
);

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
