-- 20260818222141_harden_ai_eval_rls_and_internal_rpc_grants: record of the migration applied to production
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

create policy "ai_eval_cases_admin_read" on public.ai_eval_cases for select to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_cases_admin_write" on public.ai_eval_cases for all to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))) with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_runs_admin_read" on public.ai_eval_runs for select to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_runs_admin_write" on public.ai_eval_runs for all to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))) with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_results_admin_read" on public.ai_eval_results for select to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_results_admin_write" on public.ai_eval_results for all to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))) with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_baselines_admin_read" on public.ai_eval_baselines for select to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create policy "ai_eval_baselines_admin_write" on public.ai_eval_baselines for all to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))) with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));

revoke all on function public.sync_barber_wage_obligation(uuid) from public, anon, authenticated;
grant execute on function public.sync_barber_wage_obligation(uuid) to service_role;
revoke all on function public.trg_sync_barber_wage_obligation() from public, anon, authenticated;
grant execute on function public.trg_sync_barber_wage_obligation() to service_role;
