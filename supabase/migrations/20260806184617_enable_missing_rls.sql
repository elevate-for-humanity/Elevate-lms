-- 20260806184617_enable_missing_rls: record of the migration applied to production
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

-- Resolve externally facing advisor errors. Both tables already had policies,
-- but RLS itself was disabled; product write policies also allowed everyone.

alter table public.binder_documents enable row level security;
alter table public.product_images enable row level security;

drop policy if exists "Service role can manage documents" on public.binder_documents;
drop policy if exists "Users can view own binder documents" on public.binder_documents;

create policy binder_documents_service_role
on public.binder_documents for all to service_role
using (true) with check (true);

create policy binder_documents_owner_read
on public.binder_documents for select to authenticated
using (
  exists (
    select 1 from public.digital_binders b
    where b.id = binder_documents.binder_id
      and b.user_id = (select auth.uid())
  )
);

create policy binder_documents_owner_insert
on public.binder_documents for insert to authenticated
with check (
  uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.digital_binders b
    where b.id = binder_documents.binder_id
      and b.user_id = (select auth.uid())
  )
);

create policy binder_documents_owner_update
on public.binder_documents for update to authenticated
using (
  uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.digital_binders b
    where b.id = binder_documents.binder_id
      and b.user_id = (select auth.uid())
  )
)
with check (uploaded_by = (select auth.uid()));

create policy binder_documents_owner_delete
on public.binder_documents for delete to authenticated
using (
  uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.digital_binders b
    where b.id = binder_documents.binder_id
      and b.user_id = (select auth.uid())
  )
);

drop policy if exists "Allow admin delete product images" on public.product_images;
drop policy if exists "Allow admin insert product images" on public.product_images;
drop policy if exists "Allow admin update product images" on public.product_images;
drop policy if exists "Allow read access to product images" on public.product_images;

create policy product_images_public_read
on public.product_images for select to anon, authenticated
using (true);

create policy product_images_admin_insert
on public.product_images for insert to authenticated
with check ((select public.is_admin()));

create policy product_images_admin_update
on public.product_images for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

create policy product_images_admin_delete
on public.product_images for delete to authenticated
using ((select public.is_admin()));

create policy product_images_service_role
on public.product_images for all to service_role
using (true) with check (true);
