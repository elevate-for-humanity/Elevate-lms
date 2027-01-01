-- 20261004165615_ultimate_draft_owns_media_queue: record of the migration applied to production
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

-- Retain legacy publication enforcement while separating Ultimate draft ownership.
create or replace function public.attach_credential_lesson_primary_media_job()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_profile text;
  v_job_id uuid;
  v_scene_count integer;
  v_caption_count integer;
  v_event_count integer;
  v_experience jsonb;
begin
  select compliance_profile_key
    into v_profile
  from public.courses
  where id = new.course_id;

  if v_profile is null or v_profile = 'internal_basic' then
    return new;
  end if;

  -- Ultimate owns its draft and finished-media jobs. Draft materialization
  -- must never enqueue the retired renderer. This exception grants no release.
  if new.content_json->>'ultimateDraft' = 'true' then
    if new.status <> 'draft' or new.is_published or new.approved
       or new.generation_status not in ('draft','generating')
       or jsonb_typeof(new.content_json->'blueprint'->'segments') <> 'array'
       or jsonb_array_length(new.content_json->'blueprint'->'segments') < 13
       or new.content_json->'blueprint'->>'competencyId' is distinct from new.content_json->>'competencyId'
       or not exists (
         select 1 from public.ultimate_course_builds b,
           jsonb_array_elements(b.profile->'competencies') c
         where b.course_id = new.course_id and b.status <> 'archived'
           and c->>'id' = new.content_json->>'competencyId'
       ) then
      raise exception 'ULTIMATE_CANONICAL_DRAFT_SOURCE_CONTRACT_REQUIRED:%', new.slug;
    end if;
    return new;
  end if;

  v_experience := coalesce(new.content_json->'experience', '{}'::jsonb);

  if jsonb_typeof(v_experience) <> 'object'
     or not (v_experience ? 'readingGuide')
     or not (v_experience ? 'narrationScript')
     or not (v_experience ? 'knowledgeChecks')
     or not (v_experience ? 'scenario')
     or not (v_experience ? 'caseStudy')
     or not (v_experience ? 'exercises')
     or not (v_experience ? 'practicalTask')
     or not (v_experience ? 'remediation') then
    raise exception 'CREDENTIAL_LESSON_PACKAGE_INCOMPLETE:%', new.slug;
  end if;

  if jsonb_typeof(coalesce(new.learning_objectives, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(new.learning_objectives, '[]'::jsonb)) < 1 then
    raise exception 'CREDENTIAL_LESSON_OBJECTIVES_REQUIRED:%', new.slug;
  end if;

  if nullif(trim(coalesce(new.domain_key, '')), '') is null then
    raise exception 'CREDENTIAL_LESSON_DOMAIN_REQUIRED:%', new.slug;
  end if;

  if nullif(trim(coalesce(new.script, new.script_text, '')), '') is null
     or length(trim(coalesce(new.script, new.script_text, ''))) < 200 then
    raise exception 'CREDENTIAL_LESSON_NARRATION_REQUIRED:%', new.slug;
  end if;

  if coalesce((new.video_config->>'narration_locked')::boolean, false) is not true
     or nullif(trim(coalesce(new.video_config->>'source_fingerprint', '')), '') is null then
    raise exception 'CREDENTIAL_LESSON_SOURCE_LOCK_REQUIRED:%', new.slug;
  end if;

  if jsonb_typeof(coalesce(new.scene_data->'scenes', '[]'::jsonb)) <> 'array' then
    raise exception 'CREDENTIAL_LESSON_STORYBOARD_REQUIRED:%', new.slug;
  end if;

  v_scene_count := jsonb_array_length(coalesce(new.scene_data->'scenes', '[]'::jsonb));
  if v_scene_count < 6 then
    raise exception 'CREDENTIAL_LESSON_STORYBOARD_MIN_6:%', new.slug;
  end if;

  if jsonb_typeof(coalesce(new.scene_data->'captions', '[]'::jsonb)) <> 'array' then
    raise exception 'CREDENTIAL_LESSON_CAPTIONS_REQUIRED:%', new.slug;
  end if;
  v_caption_count := jsonb_array_length(coalesce(new.scene_data->'captions', '[]'::jsonb));
  if v_caption_count < 1 then
    raise exception 'CREDENTIAL_LESSON_CAPTIONS_REQUIRED:%', new.slug;
  end if;

  if jsonb_typeof(coalesce(new.scene_data->'timeline_events', '[]'::jsonb)) <> 'array' then
    raise exception 'CREDENTIAL_LESSON_INTERACTION_EVENT_REQUIRED:%', new.slug;
  end if;
  v_event_count := jsonb_array_length(coalesce(new.scene_data->'timeline_events', '[]'::jsonb));
  if v_event_count < 1 then
    raise exception 'CREDENTIAL_LESSON_INTERACTION_EVENT_REQUIRED:%', new.slug;
  end if;

  insert into public.video_jobs (
    lesson_id,
    course_id,
    lesson_title,
    script,
    bullet_points,
    scene_data,
    asset_kind,
    asset_key,
    status,
    queued_at,
    retry_count,
    review_status,
    quality_evidence,
    created_at,
    updated_at
  ) values (
    new.id,
    new.course_id,
    new.title,
    coalesce(new.script, new.script_text),
    case
      when jsonb_typeof(new.learning_objectives) = 'array'
        then new.learning_objectives
      else '[]'::jsonb
    end,
    new.scene_data,
    'lesson',
    null,
    'queued',
    now(),
    0,
    'not_ready',
    '{}'::jsonb,
    now(),
    now()
  )
  returning id into v_job_id;

  update public.course_lessons
  set
    video_job_id = v_job_id,
    video_status = 'queued',
    video_error = null,
    media_quality_status = 'pending',
    media_quality_evidence = '{}'::jsonb,
    approved = false,
    is_published = false,
    status = 'draft',
    generation_status = 'generating',
    updated_at = now()
  where id = new.id;

  return new;
end;
$$;
