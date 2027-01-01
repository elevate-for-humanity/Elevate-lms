-- 20260806182807_secure_website_publication: record of the migration applied to production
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

-- Public visitors may read only websites explicitly published by their owner.

create policy user_websites_public_published
on public.user_websites for select to anon
using (is_published = true and status = 'active');

create policy website_pages_public_published
on public.website_pages for select to anon
using (
  status = 'active'
  and exists (
    select 1 from public.user_websites w
    where w.id = website_pages.website_id
      and w.is_published = true
      and w.status = 'active'
  )
);
