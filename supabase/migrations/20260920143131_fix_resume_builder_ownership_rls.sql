-- 20260920143131_fix_resume_builder_ownership_rls: record of the migration applied to production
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

alter table public.resumes enable row level security;

create unique index if not exists resumes_user_id_uidx
  on public.resumes(user_id)
  where user_id is not null;

drop policy if exists resumes_select_own on public.resumes;
create policy resumes_select_own
  on public.resumes
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists resumes_insert_own on public.resumes;
create policy resumes_insert_own
  on public.resumes
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists resumes_update_own on public.resumes;
create policy resumes_update_own
  on public.resumes
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists resumes_delete_own on public.resumes;
create policy resumes_delete_own
  on public.resumes
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.resumes to authenticated;
revoke all on public.resumes from anon;
