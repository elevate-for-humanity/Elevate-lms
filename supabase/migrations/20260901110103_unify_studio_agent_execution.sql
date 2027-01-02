-- 20260901110103_unify_studio_agent_execution: record of the migration applied to production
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

UPDATE public.ai_agents
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'connected', true,
      'orchestrator', 'admin-ai',
      'execution_route', '/api/admin/dev-studio/chat'
    ),
    model_hint = CASE
      WHEN model_hint IS NULL OR model_hint IN ('router', '') THEN 'auto-router'
      ELSE model_hint
    END,
    status = 'idle',
    updated_at = now()
WHERE slug IN (
  'ai-architect','ai-business-operations-manager','ai-compliance-assistant',
  'ai-debugger','ai-developer','ai-devops-engineer','ai-lms-builder',
  'ai-qa-tester','ai-website-manager','ai-workflow-builder',
  'ellie','lizzy','paris','zora'
);
