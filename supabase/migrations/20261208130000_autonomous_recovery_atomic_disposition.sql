-- Autonomous recovery: ONE transactional disposition (2026-12-08).
--
-- Before this migration the recovery sweeper performed each
-- disposition as three separate PostgREST writes — INSERT the ledger
-- event, UPDATE the row to claim it, UPDATE the row to apply the
-- disposition (lib/recovery/supabase-recovery-adapter.mjs). A sweeper
-- crash between the event insert and the disposition write stranded
-- the row permanently: the event's unique signature made every later
-- sweep treat the row as already dispositioned (duplicate) while its
-- status never changed.
--
-- This function performs the ledger insert AND the guarded row write
-- in a single transaction:
--   * duplicate signature  -> returns 'duplicate', nothing is written;
--   * row moved since it was observed (CAS guard misses) -> raises
--     AR001, the WHOLE transaction (including the event insert) rolls
--     back, so a later sweep sees a clean row and a fresh episode;
--   * otherwise            -> event + disposition commit together and
--     it returns 'applied'.
-- A crash anywhere leaves either both writes or neither — never the
-- event without its disposition.
--
-- The guard is the row's observed state: (status, updated_at) for the
-- queues that carry updated_at, (status, lease_owner) for
-- agentic_build_tasks, which has no updated_at in any migration. The
-- patch is the exact patch the adapter already computes (status,
-- recovery counter, lease clears, failure reason); it is applied with
-- jsonb_populate_record against the live row type and an explicit
-- per-column assignment list, the same pattern as
-- write_studio_attempt_step_v1.
--
-- Worker attempts belong to the executor. Current ai_tasks and queued
-- jobs get an observation only. Legacy ai_tasks can still recover via
-- the event-derived budget. Expired jobs retain their existing attempts.
--
-- paris_code_repairs is escalate-only for the sweeper (the repair
-- monitor owns repair status): its dispositions are event-only, and a
-- patch for it is refused with AR003.
begin;

create or replace function public.apply_autonomous_recovery_disposition_v1(
  p_queue_name text,
  p_record_id uuid,
  p_expected_status text,
  p_expected_updated_at timestamptz,
  p_expected_lease_owner text,
  p_event jsonb,
  p_patch jsonb
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_inserted uuid;

  v_ai public.ai_tasks%rowtype;
  v_uj public.ultimate_build_jobs%rowtype;
  v_uc public.ultimate_course_builds%rowtype;
  v_ag public.agentic_build_tasks%rowtype;
begin
  if p_queue_name is null or p_queue_name not in ('ai_tasks', 'ultimate_build_jobs', 'ultimate_course_builds', 'agentic_build_tasks', 'paris_code_repairs') then
    raise exception using errcode = 'AR002', message = 'AUTONOMOUS_RECOVERY_QUEUE_UNKNOWN';
  end if;
  if (p_event ->> 'queue_name') is distinct from p_queue_name
     or (p_event ->> 'record_id')::uuid is distinct from p_record_id
     or (p_patch is null and (p_event ->> 'action') is distinct from 'escalate') then
    raise exception using errcode = 'AR002', message = 'AUTONOMOUS_RECOVERY_EVENT_MISMATCH';
  end if;
  -- Reject old clients that still send a worker counter. Omitting it
  -- from SET also avoids firing the budget trigger on an observation.
  if p_patch is not null and (
    p_queue_name = 'paris_code_repairs'
    or p_patch ?| array['attempts','attempt_count']
    or (p_queue_name = 'ai_tasks' and exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'ai_tasks' and column_name = 'attempts'
    ))
    or (p_queue_name in ('ultimate_build_jobs', 'agentic_build_tasks') and (
      p_expected_status is distinct from 'running'
      or (
        (p_event ->> 'action' = 'reclaim' and p_patch ->> 'status' = 'queued'
          and (p_event ->> 'attempts_before')::integer < (p_event ->> 'max_attempts')::integer)
        or (p_event ->> 'action' = 'escalate' and p_patch ->> 'status' = 'failed'
          and (p_event ->> 'attempts_before')::integer >= (p_event ->> 'max_attempts')::integer)
      ) is not true
    ))
  ) then
    raise exception using errcode = 'AR003', message = 'AUTONOMOUS_RECOVERY_QUEUE_NOT_WRITABLE';
  end if;

  insert into public.autonomous_recovery_events
    (queue_name, record_id, action, reason, attempts_before, max_attempts, signature, sweeper_id)
  values (
    p_event ->> 'queue_name',
    (p_event ->> 'record_id')::uuid,
    p_event ->> 'action',
    p_event ->> 'reason',
    (p_event ->> 'attempts_before')::integer,
    (p_event ->> 'max_attempts')::integer,
    p_event ->> 'signature',
    p_event ->> 'sweeper_id'
  )
  on conflict (signature) do nothing
  returning id into v_inserted;
  if v_inserted is null then
    return 'duplicate';
  end if;

  if p_patch is null then
    return 'applied';
  end if;

  if p_queue_name = 'ai_tasks' then
    v_ai := jsonb_populate_record(null::public.ai_tasks, p_patch);
    update public.ai_tasks as t set
      status = case when p_patch ? 'status' then v_ai.status else t.status end,
      error = case when p_patch ? 'error' then v_ai.error else t.error end,
      updated_at = case when p_patch ? 'updated_at' then v_ai.updated_at else t.updated_at end
    where t.id = p_record_id and t.status = p_expected_status
      and t.updated_at is not distinct from p_expected_updated_at;
  elsif p_queue_name = 'ultimate_build_jobs' then
    v_uj := jsonb_populate_record(null::public.ultimate_build_jobs, p_patch);
    update public.ultimate_build_jobs as t set
      status = case when p_patch ? 'status' then v_uj.status else t.status end,
      last_error = case when p_patch ? 'last_error' then v_uj.last_error else t.last_error end,
      lease_owner = case when p_patch ? 'lease_owner' then v_uj.lease_owner else t.lease_owner end,
      lease_expires_at = case when p_patch ? 'lease_expires_at' then v_uj.lease_expires_at else t.lease_expires_at end,
      heartbeat_at = case when p_patch ? 'heartbeat_at' then v_uj.heartbeat_at else t.heartbeat_at end,
      available_at = case when p_patch ? 'available_at' then v_uj.available_at else t.available_at end,
      updated_at = case when p_patch ? 'updated_at' then v_uj.updated_at else t.updated_at end
    where t.id = p_record_id and t.status = p_expected_status
      and t.updated_at is not distinct from p_expected_updated_at
      and t.external_execution_id is null
      and t.attempts = (p_event ->> 'attempts_before')::integer
      and t.max_attempts = (p_event ->> 'max_attempts')::integer
      and t.lease_owner is not distinct from p_expected_lease_owner
      and (t.lease_expires_at is null or t.lease_expires_at <= clock_timestamp())
      and (t.heartbeat_at is null or t.heartbeat_at <= clock_timestamp() - interval '1 hour');
  elsif p_queue_name = 'ultimate_course_builds' then
    v_uc := jsonb_populate_record(null::public.ultimate_course_builds, p_patch);
    update public.ultimate_course_builds as t set
      status = case when p_patch ? 'status' then v_uc.status else t.status end,
      recovery_attempts = case when p_patch ? 'recovery_attempts' then v_uc.recovery_attempts else t.recovery_attempts end,
      current_step = case when p_patch ? 'current_step' then v_uc.current_step else t.current_step end,
      findings = case when p_patch ? 'findings' then v_uc.findings else t.findings end,
      updated_at = case when p_patch ? 'updated_at' then v_uc.updated_at else t.updated_at end
    where t.id = p_record_id and t.status = p_expected_status
      and t.updated_at is not distinct from p_expected_updated_at;
  elsif p_queue_name = 'agentic_build_tasks' then
    v_ag := jsonb_populate_record(null::public.agentic_build_tasks, p_patch);
    update public.agentic_build_tasks as t set
      status = case when p_patch ? 'status' then v_ag.status else t.status end,
      error = case when p_patch ? 'error' then v_ag.error else t.error end,
      lease_owner = case when p_patch ? 'lease_owner' then v_ag.lease_owner else t.lease_owner end,
      lease_expires_at = case when p_patch ? 'lease_expires_at' then v_ag.lease_expires_at else t.lease_expires_at end,
      heartbeat_at = case when p_patch ? 'heartbeat_at' then v_ag.heartbeat_at else t.heartbeat_at end,
      next_attempt_at = case when p_patch ? 'next_attempt_at' then v_ag.next_attempt_at else t.next_attempt_at end
    where t.id = p_record_id and t.status = p_expected_status
      and t.attempt_count = (p_event ->> 'attempts_before')::integer
      and t.max_attempts = (p_event ->> 'max_attempts')::integer
      and t.lease_owner is not distinct from p_expected_lease_owner
      and (t.lease_expires_at is null or t.lease_expires_at <= clock_timestamp())
      and (t.heartbeat_at is null or t.heartbeat_at <= clock_timestamp() - interval '1 hour');
  end if;

  if not found then
    raise exception using errcode = 'AR001', message = 'AUTONOMOUS_RECOVERY_LOST_CLAIM';
  end if;
  return 'applied';
end;
$$;

revoke all on function public.apply_autonomous_recovery_disposition_v1(text, uuid, text, timestamptz, text, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_autonomous_recovery_disposition_v1(text, uuid, text, timestamptz, text, jsonb, jsonb)
  to service_role;

comment on function public.apply_autonomous_recovery_disposition_v1(text, uuid, text, timestamptz, text, jsonb, jsonb) is
  'One transactional autonomous-recovery disposition: ledger event insert + CAS-guarded row write commit or roll back together. Returns applied | duplicate; raises AR001 on a lost claim (event rolled back with it).';

commit;
