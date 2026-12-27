-- Crew wake-up fix (crew-compatibility repair, Dec 27, 2026).
--
-- Root cause of PARIS_CREW_BINDING_UNVERIFIED: the crew binding
-- verification (lib/ai/runtime/crew-review.ts) correctly requires the
-- repair run to still be in_progress when a crew piece is attempted.
-- But nothing attempted the pieces during their runs' lives: the
-- ai_tasks insert trigger's wake-up filter covered only agent_type
-- UNIFIED/LIZZY in status queued/planning, and it woke
-- /api/cron/agent-queue-drain — while crew pieces are agent_type
-- ELLIE/LIZZY/ZORA inserted in status 'pending' with correlation
-- paris-repair:%, and the route that executes them is
-- /api/cron/ai-lanes-drain. So crew pieces were attempted only by the
-- 5-minute cron sweep; when that sweep went silent (Dec 27, after
-- 02:17Z), pieces sat unattempted past their runs' ends and the
-- binding check refused them — the refusal was the symptom, this
-- filter was the cause.
--
-- Fix: a crew-shaped insert now wakes ai-lanes-drain immediately,
-- mirroring the existing agent-queue wake-up, so the review is
-- attempted while the run is in_progress. The original UNIFIED/LIZZY
-- branch is preserved verbatim.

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
    timeout_milliseconds := 300000
  );
$function$;

create or replace function private.trigger_agent_queue_drain_on_task_insert()
returns trigger
language plpgsql
set search_path to 'private', 'public', 'pg_temp'
as $function$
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
  -- Crew pieces (Dec 27, 2026): a claim's division inserts one piece
  -- per lane (ELLIE/LIZZY/ZORA, status 'pending', correlation
  -- paris-repair:%). Wake the lane drain immediately so the crew
  -- review is attempted while the repair run is in_progress — the
  -- crew binding verification requires exactly that.
  if new.agent_type in ('ELLIE', 'LIZZY', 'ZORA')
     and new.status in ('queued', 'planning', 'pending')
     and new.correlation_id like 'paris-repair:%' then
    begin
      perform private.notify_ai_lanes_drain();
    exception when others then
      -- A wake-up failure must never fail the insert that caused it.
      raise warning 'ai lanes drain wake-up failed for ai_tasks row %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$function$;
