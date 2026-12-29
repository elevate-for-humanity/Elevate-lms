-- 20260930065448_host_shop_current_onboarding: record of the migration applied to production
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

create table if not exists public.host_shop_onboarding (shop_id uuid primary key references public.host_shops(id) on delete cascade, handbook_ack boolean not null default false, reporting_trained boolean not null default false, apprentice_supervisor_assigned boolean not null default false, rapids_reporting_ready boolean not null default false, completed_at timestamptz, updated_at timestamptz not null default now()); create table if not exists public.host_shop_documents (id uuid primary key default gen_random_uuid(), shop_id uuid not null references public.host_shops(id) on delete cascade, document_type text not null, file_url text not null, uploaded_by uuid references auth.users(id), status text not null default 'pending', approved boolean not null default false, approved_by uuid references auth.users(id), approved_at timestamptz, created_at timestamptz not null default now()); alter table public.host_shop_onboarding enable row level security; alter table public.host_shop_documents enable row level security; create policy "host_shop_onboarding_owner_select" on public.host_shop_onboarding for select to authenticated using (exists (select 1 from public.host_shops h where h.id=shop_id and h.owner_id=(select auth.uid()))); create policy "host_shop_documents_owner_select" on public.host_shop_documents for select to authenticated using (exists (select 1 from public.host_shops h where h.id=shop_id and h.owner_id=(select auth.uid()))); create policy "host_shop_documents_owner_insert" on public.host_shop_documents for insert to authenticated with check (uploaded_by=(select auth.uid()) and exists (select 1 from public.host_shops h where h.id=shop_id and h.owner_id=(select auth.uid())));
