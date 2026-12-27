-- Drain-chain timeout alignment (provider-joint fix, Dec 27, 2026).
--
-- The ai-lanes-drain tick budget is 900s (AI_LANES_DRAIN_BUDGET_MS in
-- lib/ai/deadline-chain.ts): the tick hosts crew reviews under the
-- owned provider's 270s clamp, so its window must exceed start
-- offset + clamp. Every layer that can cut the tick carries the same
-- budget — the route's maxDuration, the Admin service's Cloud Run
-- request timeout (deploy-admin.yml), the cron sweep's curl leash
-- (cron-scheduler.yml) — and this one: the pg_net wake-up below was
-- created by migration 20261227110000 with a 300-second timeout, so
-- a crew-woken drain was severed at 300s even though the tick it woke
-- is budgeted for 900. Recreate the function identical except for
-- the timeout.

create or replace function private.notify_ai_lanes_drain()
returns bigint
language sql
security definer
set search_path to 'private', 'public', 'net', 'pg_temp'
as $function$
  select net.http_get(
    url := 'https://admin.elevateforhumanity.org/api/cron/ai-lanes-drain',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || public.get_platform_secret('CRON_SECRET'),
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 900000
  );
$function$;
