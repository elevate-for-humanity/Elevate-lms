-- Unified agent shared memory: agent_memory (2026-12-13)
--
-- The unified agent surface (lib/ai/unified) shares one scope-keyed
-- memory across PARIS, ELLIE, LIZZY and ZORA through the
-- SupabaseSharedMemory adapter (lib/ai/unified/shared-memory.ts). The
-- adapter reads/writes rows of shape (tenant_id, user_id, memory_key,
-- value, written_by, updated_at) and upserts on
-- (tenant_id, user_id, memory_key); every query filters on BOTH tenant
-- and user — that filter is the isolation boundary. No table with that
-- shape existed: the canonical ai_scoped_memory table uses
-- (scope_type, scope_id, memory_value) and cannot serve the adapter, so
-- the unified surface had no production memory store and was never
-- instantiated outside tests. This migration creates the table the
-- adapter expects, with the same service-role-only RLS posture as
-- ai_scoped_memory.
--
-- Additive and idempotent only. NOTE: like every migration, this file
-- must be registered in scripts/supabase/reviewed-stabilization-migrations.mjs
-- (individually reviewed entry with sha256 pin) before the release's
-- database push will apply it.

CREATE TABLE IF NOT EXISTS public.agent_memory (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  memory_key text NOT NULL,
  value jsonb NOT NULL,
  written_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, memory_key)
);

ALTER TABLE public.agent_memory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service role agent memory" ON public.agent_memory;
CREATE POLICY "service role agent memory" ON public.agent_memory
  FOR ALL TO service_role USING (true) WITH CHECK (true);
