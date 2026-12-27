-- PARIS heartbeat: an in-house carrier for the repair-engine tick and the
-- queue detector (stall repair, Dec 27, 2026).
--
-- Root cause this cures: the tick (POST /api/cron/paris-code-repair,
-- phase "tick") and the detector (POST /api/cron/paris-queue-detector)
-- were fired ONLY by GitHub Actions schedule delivery (cron-scheduler's
-- queue-processors job and the paris-code-repair monitor). GitHub's
-- schedule delivery for this repo was already sparse all of Dec 26 and
-- stopped entirely after 2026-12-27T02:52Z; the last tick landed at
-- 02:55:03Z and PARIS then sat silent for hours with work queued — the
-- self-healing detector shared the dead carrier, so nothing detected
-- the silence. The machinery itself was proven sound (the detector's
-- hands-off burst at 00:23:59Z the same night).
--
-- This migration gives PARIS a heartbeat inside the platform's own
-- house, on the established pg_cron + pg_net pattern the platform
-- already runs (e.g. paris-application-router-every-minute): two pg_cron
-- jobs on a */5 cadence fire the exact calls cron-scheduler's
-- queue-processors job makes, under the platform's own scheduler
-- identity. The credential is read inside the database through the
-- platform's own get_platform_secret RPC and never leaves Postgres.
-- The GitHub carriers remain as redundant backstops; claims and phase
-- leasing are atomic, so either carrier alone keeps the engine alive
-- and both together cannot double-claim.

create or replace function public.paris_heartbeat_post(p_path text, p_body jsonb)
returns bigint
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $func$
declare
  v_secret text;
  v_request_id bigint;
begin
  if p_path not in ('/api/cron/paris-code-repair', '/api/cron/paris-queue-detector') then
    raise exception 'PARIS_HEARTBEAT_PATH_FORBIDDEN';
  end if;
  v_secret := public.get_platform_secret('CRON_SECRET');
  if v_secret is null or length(v_secret) = 0 then
    raise exception 'PARIS_HEARTBEAT_SECRET_MISSING';
  end if;
  select net.http_post(
    url := 'https://admin.elevateforhumanity.org' || p_path,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    body := coalesce(p_body, '{}'::jsonb),
    timeout_milliseconds := 290000
  ) into v_request_id;
  return v_request_id;
end;
$func$;

revoke all on function public.paris_heartbeat_post(text, jsonb) from public;
revoke all on function public.paris_heartbeat_post(text, jsonb) from anon;
revoke all on function public.paris_heartbeat_post(text, jsonb) from authenticated;
revoke all on function public.paris_heartbeat_post(text, jsonb) from service_role;

select cron.unschedule('paris-repair-tick-inhouse')
where exists (select 1 from cron.job where jobname = 'paris-repair-tick-inhouse');

select cron.unschedule('paris-queue-detector-inhouse')
where exists (select 1 from cron.job where jobname = 'paris-queue-detector-inhouse');

select cron.schedule(
  'paris-repair-tick-inhouse',
  '*/5 * * * *',
  $job$select public.paris_heartbeat_post('/api/cron/paris-code-repair', '{"phase":"tick"}'::jsonb)$job$
);

select cron.schedule(
  'paris-queue-detector-inhouse',
  '*/5 * * * *',
  $job$select public.paris_heartbeat_post('/api/cron/paris-queue-detector', '{}'::jsonb)$job$
);
