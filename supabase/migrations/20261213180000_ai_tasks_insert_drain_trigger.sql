-- Event trigger for the agent queue (Dec 13, 2026).
--
-- Elizabeth's direction: the agent queues must not wait on any
-- schedule — when work arrives, it runs. The drains in
-- lib/autopilot/agent-queue-drain.ts (Lizzy's queue, the unified
-- four-agent surface, stale Studio recovery) are therefore woken
-- the moment a claimable row lands in public.ai_tasks:
--
--   * In-process: the app's creation paths (createAiTask, the
--     unified workflows route) fire lib/autopilot/agent-queue-trigger
--     right after their insert.
--   * Database: THIS trigger covers every other insert — direct
--     SQL, the bind_original_studio_task_v1 RPC, Lizzy child rows
--     created mid-drain — by calling the same drain over HTTP
--     through pg_net, following the established
--     private.wake_course_video_worker() pattern
--     (20260925104000_course_video_worker_supabase_schedule.sql).
--
-- Auth is the repo's existing mechanism: the CRON_SECRET platform
-- secret, read server-side by public.get_platform_secret — the
-- secret value never leaves the database except as the drain
-- route's Authorization header.
--
-- Failure semantics: the wake-up can never fail an insert. The
-- trigger body swallows and warns on any error (pg_net down,
-- secret missing, permission drift), the HTTP call itself is
-- asynchronous (pg_net queues it), and a missed wake-up is still
-- covered by the manual workflow_dispatch and the daily autopilot
-- tick backstop.
--
-- Deliberately NOT created here: any pg_cron schedule. The queue
-- no longer rides one.

create schema if not exists private;

-- The wake-up call. Security definer (unlike the cron-called wake
-- function, which only ever runs as postgres): a trigger fires
-- under whatever role performed the insert, and the call must work
-- for all of them while the function itself stays un-callable by
-- API roles — it takes no arguments, targets one fixed URL, and
-- returns nothing but the pg_net request id.
create or replace function private.notify_agent_queue_drain()
returns bigint
language sql
security definer
set search_path = private, public, net, pg_temp
as $$
  select net.http_get(
    url := 'https://admin.elevateforhumanity.org/api/cron/agent-queue-drain',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || public.get_platform_secret('CRON_SECRET'),
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 60000
  );
$$;

revoke all on function private.notify_agent_queue_drain() from public, anon, authenticated;
grant execute on function private.notify_agent_queue_drain() to service_role;

create or replace function private.trigger_agent_queue_drain_on_task_insert()
returns trigger
language plpgsql
security invoker
set search_path = private, public, pg_temp
as $$
begin
  -- Fire only for rows the drain can actually claim, mirroring the
  -- drains' own claim predicates (agent_type + claimable status +
  -- not bound to a Studio run): both drains claim
  -- status in ('queued','planning') with studio_run_id and
  -- studio_run_step_id null, the unified drain for agent_type
  -- 'UNIFIED' and Lizzy's drain for 'LIZZY'. Other inserts — PARIS
  -- execution receipts inserted already 'running', tasks awaiting
  -- approval — would make the call a pure no-op, so they skip it.
  -- The drain stays the authority on claimability (e.g. Lizzy's
  -- __executionMode exclusion); this filter is a wake-up, not a
  -- second claim implementation.
  if new.agent_type in ('UNIFIED', 'LIZZY')
     and new.status in ('queued', 'planning')
     and new.studio_run_id is null
     and new.studio_run_step_id is null then
    begin
      perform private.notify_agent_queue_drain();
    exception when others then
      -- A wake-up failure must never fail the insert that caused it.
      raise warning 'agent queue drain wake-up failed for ai_tasks row %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

revoke all on function private.trigger_agent_queue_drain_on_task_insert() from public, anon, authenticated;

drop trigger if exists ai_tasks_agent_queue_drain_on_insert on public.ai_tasks;
create trigger ai_tasks_agent_queue_drain_on_insert
  after insert on public.ai_tasks
  for each row
  execute function private.trigger_agent_queue_drain_on_task_insert();
