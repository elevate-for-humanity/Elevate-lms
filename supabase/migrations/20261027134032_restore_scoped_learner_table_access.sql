-- 20261027134032_restore_scoped_learner_table_access: record of the migration applied to production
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

drop policy if exists onboarding_progress_tenant_select on public.onboarding_progress; drop policy if exists onboarding_progress_tenant_insert on public.onboarding_progress; drop policy if exists onboarding_progress_tenant_update on public.onboarding_progress; do $guard$ begin if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('digital_binders','onboarding_progress','leaderboard_scores') and not c.relrowsecurity) then raise exception 'Learner table row security must remain enabled'; end if; end; $guard$; grant select,insert,update on public.digital_binders to authenticated; grant select,insert,update on public.onboarding_progress to authenticated; grant select on public.leaderboard_scores to authenticated;
