-- 20260906184612_add_safe_public_microcourse_catalog_rpc: record of the migration applied to production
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

create or replace function public.get_public_microcourse_catalog()
returns table (
  id uuid,
  slug text,
  title text,
  description text,
  category text,
  duration_hours numeric,
  is_free boolean,
  provider_enrollment_url text,
  retail_price_cents integer,
  currency text,
  provider_display_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    m.id, m.slug, m.title, m.description, m.category, m.duration_hours,
    m.is_free, m.provider_enrollment_url, m.retail_price_cents, m.currency,
    p.display_name
  from public.microcourses m
  join public.microcourse_providers p on p.id = m.provider_id
  where m.status = 'active' and p.active
  order by m.category, m.title
$$;
revoke all on function public.get_public_microcourse_catalog() from public;
grant execute on function public.get_public_microcourse_catalog() to anon, authenticated;
