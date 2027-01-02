-- 20260820102038_retire_simulated_copilot_deployments: record of the migration applied to production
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

-- Preserve historical copilot configuration snapshots as audit history, then retire
-- the simulated deployment table. Real deployment/build evidence is ai_deployments.
INSERT INTO public.audit_logs (
  action,
  actor_id,
  target_type,
  target_id,
  metadata,
  created_at,
  actor_role,
  resource_type,
  resource_id,
  event_type,
  status,
  source
)
SELECT
  'copilot.configuration_archived',
  deployed_by,
  'copilot_configuration',
  id::text,
  jsonb_build_object(
    'copilot_type', copilot_type,
    'config', config,
    'previous_status', status,
    'deployed_at', deployed_at,
    'updated_at', updated_at,
    'reason', 'Retired simulated copilot deployment registry; not production deployment evidence'
  ),
  coalesce(deployed_at, now()),
  'admin',
  'copilot_configuration',
  id::text,
  'architecture_migration',
  'archived',
  'copilot_deployments'
FROM public.copilot_deployments;

DROP TABLE public.copilot_deployments;
