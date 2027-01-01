-- 20260913111556_bound_expired_video_lease_retries: record of the migration applied to production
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

-- Prevent long-running or crashed media work from being reclaimed forever.
-- A queued job must still have retry budget, and an expired rendering lease
-- consumes one retry before it can be reclaimed.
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
    and v.lease_expires_at is not null
    and v.lease_expires_at <= now()
    and coalesce(v.retry_count, 0) >= 3
    and v.dead_lettered_at is null
    and (p_course_id is null or v.course_id = p_course_id);

  return query
  with candidates as (
    select v.id, v.status
    from public.video_jobs v
    where (
        (
          v.status = 'queued'
          and coalesce(v.retry_count, 0) < 3
          and (v.next_retry_at is null or v.next_retry_at <= now())
        )
        or (
          v.status = 'rendering'
          and v.lease_expires_at is not null
          and v.lease_expires_at <= now()
          and coalesce(v.retry_count, 0) < 3
        )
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
        when c.status = 'rendering' then coalesce(v.retry_count, 0) + 1
        else coalesce(v.retry_count, 0)
      end,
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
  'Atomically claims bounded queued jobs or expired rendering leases without exceeding retry limits.';
