-- AI team wiring (Dec 23, 2026) — ZORA's verdict home, the widened
-- queue wake-up, and the lanes' scheduled-operation bindings.
--
-- 1. compliance_events: the compliance ledger existed since the
--    baseline with zero writers and no attribution columns. Add the
--    author/agent attribution, the item/task links, and the signed
--    verdict fields ZORA's writer (lib/ai/compliance-ledger.ts)
--    records, plus the RLS policies and grants her write path needs
--    (service_role writes; admins read). Before this migration the
--    table had no policies at all.
--
-- 2. ai_tasks insert wake-up: the Dec 13 trigger fired only for
--    agent_type IN ('UNIFIED','LIZZY') and status IN
--    ('queued','planning'). ELLIE and ZORA rows — and any lane's
--    'pending' rows (the table default, the Dec 18 stranding class)
--    — never woke a drain. Widen both lists; the drains remain the
--    authority on claimability.
--
-- 3. ai_agents: record the scheduled-operation bindings for LIZZY
--    and ZORA (engine ids, drain routes, producer/ledger/feed
--    modules) on their canonical registry rows, so the wiring is
--    inspectable from the agent record itself.

-- ── 1. compliance_events attribution + access ─────────────────────
ALTER TABLE public.compliance_events
  ADD COLUMN IF NOT EXISTS agent_type text NOT NULL DEFAULT 'SYSTEM',
  ADD COLUMN IF NOT EXISTS compliance_item_id uuid REFERENCES public.compliance_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES public.ai_tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verdict text,
  ADD COLUMN IF NOT EXISTS signature text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'compliance_events_agent_type_check'
  ) THEN
    ALTER TABLE public.compliance_events
      ADD CONSTRAINT compliance_events_agent_type_check
      CHECK (agent_type IN ('PARIS', 'ELLIE', 'LIZZY', 'ZORA', 'HUMAN', 'SYSTEM'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS compliance_events_agent_created_idx
  ON public.compliance_events (agent_type, created_at DESC);
CREATE INDEX IF NOT EXISTS compliance_events_item_idx
  ON public.compliance_events (compliance_item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS compliance_events_task_idx
  ON public.compliance_events (task_id);

ALTER TABLE public.compliance_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "compliance_events_admin_read" ON public.compliance_events;
CREATE POLICY "compliance_events_admin_read" ON public.compliance_events
  FOR SELECT TO authenticated
  USING (public.is_admin_role());

DROP POLICY IF EXISTS "compliance_events_service_role_all" ON public.compliance_events;
CREATE POLICY "compliance_events_service_role_all" ON public.compliance_events
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

REVOKE ALL ON public.compliance_events FROM anon, authenticated;
GRANT SELECT ON public.compliance_events TO authenticated;
GRANT ALL ON public.compliance_events TO service_role;

-- ── 2. Widen the ai_tasks insert wake-up to every lane ────────────
create or replace function private.trigger_agent_queue_drain_on_task_insert()
returns trigger
language plpgsql
security invoker
set search_path = private, public, pg_temp
as $$
begin
  -- Fire for every row a lane or unified drain can claim: the three
  -- lane agent types (ELLIE, LIZZY, ZORA) plus UNIFIED, in any claimable status —
  -- including 'pending', the ai_tasks DEFAULT that stranded rows at
  -- attempts=0 before Dec 18, 2026. Studio-bound rows stay excluded
  -- (their runner owns them); the drains stay the authority on
  -- claimability.
  if new.agent_type in ('UNIFIED', 'ELLIE', 'LIZZY', 'ZORA')
     and new.status in ('queued', 'planning', 'pending')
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

-- ── 3. Agent registry bindings for scheduled operation ────────────
UPDATE public.ai_agents
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'engine_id', 'lizzy-engine-v1',
      'drain_routes', jsonb_build_array('/api/cron/ai-lanes-drain', '/api/cron/agent-queue-drain'),
      'sweep', 'cron-scheduler queue-processors, every 5 minutes, plus the ai_tasks insert trigger',
      'feed_health', 'lib/ai/lizzy/feed-health.ts (metadata.lizzy_feed heartbeat + staleness alarm)'
    ),
    updated_at = now()
WHERE slug = 'lizzy';

UPDATE public.ai_agents
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'engine_id', 'zora-engine-v1',
      'drain_routes', jsonb_build_array('/api/cron/ai-lanes-drain', '/api/cron/agent-queue-drain'),
      'producer', 'lib/ai/zora-producer.ts (provider_compliance_artifacts, compliance_items, compliance_evidence)',
      'ledger', 'public.compliance_events via lib/ai/compliance-ledger.ts',
      'verification_secret', 'ZORA_VERIFICATION_SECRET (platform_secrets)'
    ),
    updated_at = now()
WHERE slug = 'zora';
