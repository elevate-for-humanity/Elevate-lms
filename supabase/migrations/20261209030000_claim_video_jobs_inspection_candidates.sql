-- Inspection candidates: a durable video candidate that already carries a
-- video_url but no current-gate quality evidence can never be claimed by the
-- render candidates (which require a null URL) and can never be promoted by
-- the verified-completion blocks (which require approved review plus current
-- evidence). Evidence is minted only inside the worker after a fresh render,
-- so those rows were stranded in queued/complete + not_ready forever.
-- This revision (1) adds an inspection candidate class for queued and
-- complete not_ready rows that carry a URL and lack current-gate evidence —
-- the worker branches on the claimed row's video_url and runs the quality
-- gate against the EXISTING file instead of re-rendering — and (2) aligns
-- the promotion blocks' gate pin with the live gate, media-quality-v9
-- (lib/video/media-quality-gate.ts MEDIA_QUALITY_GATE_VERSION); the previous
-- media-quality-v7 pin matched zero production rows.
CREATE OR REPLACE FUNCTION public.claim_video_jobs(p_limit integer, p_course_id uuid DEFAULT NULL::uuid, p_lease_seconds integer DEFAULT 900)
 RETURNS SETOF video_jobs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_limit < 1 or p_limit > 4 then
    raise exception 'p_limit must be between 1 and 4';
  end if;
  if p_lease_seconds < 60 or p_lease_seconds > 3600 then
    raise exception 'p_lease_seconds must be between 60 and 3600';
  end if;

  update public.video_jobs v
  set status = 'complete',
      review_status = case
        when coalesce(v.review_status, 'not_ready') = 'not_ready' then 'pending_review'
        else v.review_status
      end,
      completed_at = coalesce(v.completed_at, now()),
      error_message = null,
      failure_class = null,
      next_retry_at = null,
      dead_lettered_at = null,
      lease_token = null,
      lease_expires_at = null,
      heartbeat_at = null,
      updated_at = now()
  where (
      v.status = 'queued'
      or (
        v.status = 'rendering'
        and v.lease_expires_at is not null
        and v.lease_expires_at <= now()
      )
    )
    and nullif(btrim(v.video_url), '') is not null
    -- A URL alone is a candidate, not verified media completion.
    and v.review_status = 'approved'
    and v.quality_evidence->>'gateVersion' = 'media-quality-v9'
    and v.quality_evidence ?& array['mediaSha256', 'captionUrl', 'transcriptUrl']
    and (p_course_id is null or v.course_id = p_course_id);

  update public.course_lessons l
  set video_status = 'complete',
      video_url = v.video_url,
      video_error = null,
      media_origin = 'generated',
      media_quality_status = case
        when l.media_quality_status = 'approved' then 'approved'
        else 'pending'
      end,
      video_generated_at = coalesce(l.video_generated_at, v.completed_at, now()),
      updated_at = now()
  from public.video_jobs v
  where l.video_job_id = v.id
    and l.id = v.lesson_id
    and v.asset_kind = 'lesson'
    and v.status = 'complete'
    and nullif(btrim(v.video_url), '') is not null
    -- A URL alone is a candidate, not verified media completion.
    and v.review_status = 'approved'
    and v.quality_evidence->>'gateVersion' = 'media-quality-v9'
    and v.quality_evidence ?& array['mediaSha256', 'captionUrl', 'transcriptUrl']
    and (p_course_id is null or v.course_id = p_course_id)
    and coalesce(l.generation_status, '') not in ('generated', 'verification_ready', 'certificate_ready', 'approved', 'complete', 'completed', 'published')
    and l.approved is not true
    and l.is_published is not true
    and l.status is distinct from 'published';

  update public.video_jobs v
  set status = 'failed',
      failure_class = coalesce(v.failure_class, 'retry_exhausted'),
      error_message = coalesce(
        nullif(v.error_message, ''),
        'Expired rendering lease reached the retry limit'
      ),
      dead_lettered_at = coalesce(v.dead_lettered_at, now()),
      next_retry_at = null,
      lease_token = null,
      lease_expires_at = null,
      heartbeat_at = null,
      updated_at = now()
  where v.status = 'rendering'
    and nullif(btrim(v.video_url), '') is null
    and v.lease_expires_at is not null
    and v.lease_expires_at <= now()
    and coalesce(v.retry_count, 0) >= 3
    and v.dead_lettered_at is null
    and (p_course_id is null or v.course_id = p_course_id);

  -- A queued row at the retry ceiling cannot be claimed because candidates
  -- require retry_count < 3. Convert that impossible state into an explicit
  -- terminal failure instead of leaving an empty video silently queued forever.
  update public.video_jobs v
  set status = 'failed',
      failure_class = coalesce(v.failure_class, 'retry_exhausted'),
      error_message = coalesce(
        nullif(v.error_message, ''),
        'Queued video job reached the retry limit without a durable video candidate'
      ),
      dead_lettered_at = coalesce(v.dead_lettered_at, now()),
      next_retry_at = null,
      lease_token = null,
      lease_expires_at = null,
      heartbeat_at = null,
      updated_at = now()
  where v.status = 'queued'
    and nullif(btrim(v.video_url), '') is null
    and coalesce(v.retry_count, 0) >= 3
    and v.dead_lettered_at is null
    and (p_course_id is null or v.course_id = p_course_id);

  update public.course_lessons l
  set video_status = 'failed',
      video_error = v.error_message,
      updated_at = now()
  from public.video_jobs v
  where l.video_job_id = v.id
    and l.id = v.lesson_id
    and v.asset_kind = 'lesson'
    and v.status = 'failed'
    and v.failure_class = 'retry_exhausted'
    and v.dead_lettered_at is not null
    and (p_course_id is null or v.course_id = p_course_id)
    and coalesce(l.generation_status, '') not in ('generated', 'verification_ready', 'certificate_ready', 'approved', 'complete', 'completed', 'published')
    and l.approved is not true
    and l.is_published is not true
    and l.status is distinct from 'published'
    and (l.video_status is distinct from 'failed' or l.video_error is distinct from v.error_message);

  return query
  with candidates as (
    select v.id, v.status
    from public.video_jobs v
    where (
        (
          v.status = 'queued'
          and nullif(btrim(v.video_url), '') is null
          and coalesce(v.retry_count, 0) < 3
          and (v.next_retry_at is null or v.next_retry_at <= now())
        )
        or (
          v.status = 'rendering'
          and nullif(btrim(v.video_url), '') is null
          and v.lease_expires_at is not null
          and v.lease_expires_at <= now()
          and coalesce(v.retry_count, 0) < 3
        )
        or (
          -- Inspection candidates: a durable candidate that already carries
          -- a video_url but no current-gate quality evidence. The worker
          -- runs the quality gate against the existing file instead of
          -- re-rendering; the claim transition below preserves video_url
          -- and quality_evidence for this class so the gate verdict, not
          -- the claim, decides completion.
          v.status in ('queued', 'complete')
          and coalesce(v.review_status, 'not_ready') = 'not_ready'
          and nullif(btrim(v.video_url), '') is not null
          and (
            v.quality_evidence is null
            or v.quality_evidence = '{}'::jsonb
            or v.quality_evidence->>'gateVersion' is distinct from 'media-quality-v9'
            or not (v.quality_evidence ?& array['mediaSha256', 'captionUrl', 'transcriptUrl'])
          )
        )
        -- Failed lessons require a deliberate repair and explicit restart.
      )
      and v.dead_lettered_at is null
      and (p_course_id is null or v.course_id = p_course_id)
    order by v.asset_kind asc, v.queued_at asc, v.id asc
    for update skip locked
    limit p_limit
  )
  update public.video_jobs v
  set status = 'rendering',
      retry_count = case
        when c.status in ('rendering', 'failed') then coalesce(v.retry_count, 0) + 1
        else coalesce(v.retry_count, 0)
      end,
      started_at = case
        when c.status in ('rendering', 'failed') then now()
        else coalesce(v.started_at, now())
      end,
      heartbeat_at = now(),
      lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      completed_at = null,
      previous_video_url = case
        when c.status = 'failed' then coalesce(nullif(btrim(v.video_url), ''), v.previous_video_url)
        else v.previous_video_url
      end,
      video_url = case when c.status = 'failed' then null else v.video_url end,
      audio_url = case when c.status = 'failed' then null else v.audio_url end,
      scene_count = case when c.status = 'failed' then null else v.scene_count end,
      duration_seconds = case when c.status = 'failed' then null else v.duration_seconds end,
      scene_data = case
        when c.status = 'failed' and v.failure_class = 'quality' then null
        else v.scene_data
      end,
      review_status = case when c.status = 'failed' then 'not_ready' else v.review_status end,
      quality_evidence = case when c.status = 'failed' then '{}'::jsonb else v.quality_evidence end,
      error_message = case when c.status in ('rendering', 'failed') then null else v.error_message end,
      failure_class = case when c.status in ('rendering', 'failed') then null else v.failure_class end,
      next_retry_at = case when c.status = 'failed' then null else v.next_retry_at end,
      dead_lettered_at = null,
      updated_at = now()
  from candidates c
  where v.id = c.id
  returning v.*;
end;
$function$
