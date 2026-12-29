-- 20260822184845_agentic_run_credit_accounting: record of the migration applied to production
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

create or replace function public.increment_agentic_run_credits(p_run_id uuid,p_credits integer) returns integer language plpgsql security definer set search_path=public as $$ declare v_total integer; begin if p_credits < 0 then raise exception 'credits must be non-negative'; end if; update public.agentic_build_runs set credits_used=credits_used+p_credits where id=p_run_id returning credits_used into v_total; if v_total is null then raise exception 'agentic run not found'; end if; return v_total; end; $$; revoke all on function public.increment_agentic_run_credits(uuid,integer) from public; revoke all on function public.increment_agentic_run_credits(uuid,integer) from anon; revoke all on function public.increment_agentic_run_credits(uuid,integer) from authenticated;
