-- Agent queue drain: an in-house carrier for the Studio step drain
-- (Invicta platform-job stall repair, Dec 28, 2026).
--
-- Root cause this cures: the agent queue drain
-- (GET /api/cron/agent-queue-drain) is the only host of
-- drainStudioSteps, which executes every Invicta customer lane —
-- including the platform-workspace lane (invicta_platform_jobs). Its
-- only clock was GitHub Actions schedule delivery (cron-scheduler's
-- */5 queue-processors sweep). That delivery is demonstrably not
-- materializing for this repo: the last 30 Cron Scheduler runs are
-- 30 minutes to 4 hours apart, the */5 pattern never appears, and in
-- the runs that do occur the queue-processors job is `skipped`
-- (delayed runs of other patterns). The one queue-processors run
-- that did execute (workflow_dispatch, Dec 28 11:12Z) predated the
-- platform lane reaching the serving build, and its step drain
-- examined only three stale September candidate runs. No insert
-- trigger wakes this drain for studio_runs either: the ai_tasks
-- trigger wakes it only for UNIFIED/LIZZY inserts, and platform-job
-- admission writes studio_runs + invicta_platform_jobs, never
-- ai_tasks. The in-house pg_cron carrier built for PARIS on Dec 27
-- (20261227070000) whitelists only the two PARIS routes. Net effect,
-- observed live: three admitted platform jobs sat at
-- invicta_platform_jobs.state='reserved' with dispatch_id null for
-- hours — admission worked, credits were charged, and no carrier
-- ever came to execute them.
--
-- This migration gives the drain the same in-house heartbeat PARIS
-- already runs on: a pg_cron job on a */5 cadence fires the exact
-- call cron-scheduler's queue-processors job makes, under the
-- platform's own scheduler identity. The credential is read inside
-- the database through the platform's own get_platform_secret RPC
-- and never leaves Postgres. The GitHub carrier remains as a
-- redundant backstop; the drain's claims are lease-fenced, so
-- either carrier alone keeps the lanes alive and both together
-- cannot double-claim. The route is GET-only, so the carrier uses
-- net.http_get (the PARIS carrier's routes accept POST; this one
-- does not).

create or replace function public.agent_queue_drain_heartbeat()
returns bigint
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $func$
declare
  v_secret text;
  v_request_id bigint;
begin
  v_secret := public.get_platform_secret('CRON_SECRET');
  if v_secret is null or length(v_secret) = 0 then
    raise exception 'AGENT_QUEUE_DRAIN_HEARTBEAT_SECRET_MISSING';
  end if;
  select net.http_get(
    url := 'https://admin.elevateforhumanity.org/api/cron/agent-queue-drain',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    timeout_milliseconds := 90000
  ) into v_request_id;
  return v_request_id;
end;
$func$;

revoke all on function public.agent_queue_drain_heartbeat() from public;
revoke all on function public.agent_queue_drain_heartbeat() from anon;
revoke all on function public.agent_queue_drain_heartbeat() from authenticated;
revoke all on function public.agent_queue_drain_heartbeat() from service_role;

select cron.unschedule('agent-queue-drain-inhouse')
where exists (select 1 from cron.job where jobname = 'agent-queue-drain-inhouse');

select cron.schedule(
  'agent-queue-drain-inhouse',
  '*/5 * * * *',
  $job$select public.agent_queue_drain_heartbeat()$job$
);
