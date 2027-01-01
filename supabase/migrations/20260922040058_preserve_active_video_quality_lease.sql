-- 20260922040058_preserve_active_video_quality_lease: record of the migration applied to production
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

-- A completed render is persisted before canonical audiovisual QA runs. Do not
-- reclaim that durable candidate while the renderer still owns a live lease;
-- doing so would clear the lease and strand the job at pending_review without
-- quality evidence.

create or replace function public.claim_video_jobs(
  p_limit integer,
  p_course_id uuid default null,
  p_lease_seconds integer default 900
)
returns setof public.video_jobs
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_limit < 1 or p_limit > 4 then
    raise exception 'p_limit must be between 1 and 4';
  end if;
  if p_lease_seconds < 60 or p_lease_seconds > 3600 then
    raise exception 'p_lease_seconds must be between 60 and 3600';
  end if;

  -- Reconcile only queued candidates or rendering candidates whose lease has
  -- actually expired. A live rendering lease may be running media QA after
  -- markCandidate has already stored video_url.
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
    and (p_course_id is null or v.course_id = p_course_id)
    and l.generation_status not in ('approved', 'complete', 'completed', 'published');

  update public.video_jobs v
  set status = 'failed',
      failure_class = coalesce(v.failure_class, 'retry_exhausted'),
      error_message = coalesce(nullif(v.error_message, ''), 'Expired rendering lease reached the retry limit'),
      dead_lettered_at = coalesce(v.dead_lettered_at, now()),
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
    and (l.video_status is distinct from 'failed' or l.video_error is distinct from v.error_message);

  return query
  with candidates as (
    select v.id, v.status
    from public.video_jobs v
    where nullif(btrim(v.video_url), '') is null
      and (
        (v.status = 'queued' and coalesce(v.retry_count, 0) < 3 and (v.next_retry_at is null or v.next_retry_at <= now()))
        or (v.status = 'rendering' and v.lease_expires_at is not null and v.lease_expires_at <= now() and coalesce(v.retry_count, 0) < 3)
      )
      and v.dead_lettered_at is null
      and (p_course_id is null or v.course_id = p_course_id)
    order by v.asset_kind asc, v.queued_at asc, v.id asc
    for update skip locked
    limit p_limit
  )
  update public.video_jobs v
  set status = 'rendering',
      retry_count = case when c.status = 'rendering' then coalesce(v.retry_count, 0) + 1 else coalesce(v.retry_count, 0) end,
      started_at = case when c.status = 'rendering' then now() else coalesce(v.started_at, now()) end,
      heartbeat_at = now(),
      lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      completed_at = null,
      error_message = case when c.status = 'rendering' then null else v.error_message end,
      failure_class = case when c.status = 'rendering' then null else v.failure_class end,
      updated_at = now()
  from candidates c
  where v.id = c.id
  returning v.*;
end;
$$;

revoke execute on function public.claim_video_jobs(integer, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_video_jobs(integer, uuid, integer) to service_role;

comment on function public.claim_video_jobs(integer, uuid, integer) is
  'Reconciles abandoned durable outputs, preserves live QA leases, bounds expired retries, and atomically claims canonical video jobs.';
