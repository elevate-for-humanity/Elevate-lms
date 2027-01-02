-- 20261106181349_restrict_client_integration_changes_to_platform_owner: record of the migration applied to production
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

alter table public.integration_configs enable row level security;
create policy owner_approval_insert on public.integration_configs as restrictive for insert to anon, authenticated with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_update on public.integration_configs as restrictive for update to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true))) with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_delete on public.integration_configs as restrictive for delete to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
alter table public.platform_integrations enable row level security;
create policy owner_approval_insert on public.platform_integrations as restrictive for insert to anon, authenticated with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_update on public.platform_integrations as restrictive for update to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true))) with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_delete on public.platform_integrations as restrictive for delete to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
alter table public.api_keys enable row level security;
create policy owner_approval_insert on public.api_keys as restrictive for insert to anon, authenticated with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_update on public.api_keys as restrictive for update to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true))) with check (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
create policy owner_approval_delete on public.api_keys as restrictive for delete to anon, authenticated using (((select auth.uid()) = '964dc85a-bce8-4e67-92eb-198ffafb2384'::uuid and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true and p.suspended is not true)));
