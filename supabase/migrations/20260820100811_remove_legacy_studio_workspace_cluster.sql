-- 20260820100811_remove_legacy_studio_workspace_cluster: record of the migration applied to production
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

-- Retire the unused pre-unification Studio workspace/repository schema.
-- All tables were verified empty on 2026-08-20, have no runtime repository consumers,
-- and have no function/view dependencies. Foreign keys are internal to this cluster
-- except for ordinary ownership references to public.users.

DROP TABLE IF EXISTS public.studio_terminal_commands;
DROP TABLE IF EXISTS public.studio_comments;
DROP TABLE IF EXISTS public.studio_commit_cache;
DROP TABLE IF EXISTS public.studio_favorites;
DROP TABLE IF EXISTS public.studio_recent_files;
DROP TABLE IF EXISTS public.studio_shares;
DROP TABLE IF EXISTS public.studio_files;
DROP TABLE IF EXISTS public.studio_terminal_sessions;
DROP TABLE IF EXISTS public.studio_settings;
DROP TABLE IF EXISTS public.studio_deploy_tokens;
DROP TABLE IF EXISTS public.studio_pr_tracking;
DROP TABLE IF EXISTS public.studio_repos;
DROP TABLE IF EXISTS public.studio_workspaces;
