-- 20260810023405_link_shops_to_canonical_partners: record of the migration applied to production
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

alter table public.shops
  add column if not exists partner_id uuid references public.partners(id) on delete set null;

create index if not exists idx_shops_partner_id on public.shops(partner_id);

with candidates as (
  select
    s.id as shop_id,
    p.id as partner_id,
    count(*) over (partition by s.id) as match_count
  from public.shops s
  join public.partners p
    on (
      regexp_replace(lower(coalesce(s.name, '')), '[^a-z0-9]+', '', 'g') =
      regexp_replace(lower(coalesce(nullif(p.shop_name, ''), nullif(p.dba, ''), p.name, '')), '[^a-z0-9]+', '', 'g')
    )
    or (
      nullif(regexp_replace(coalesce(s.phone, ''), '[^0-9]+', '', 'g'), '') is not null
      and regexp_replace(coalesce(s.phone, ''), '[^0-9]+', '', 'g') =
          regexp_replace(coalesce(nullif(p.contact_phone, ''), p.phone, ''), '[^0-9]+', '', 'g')
      and coalesce(s.zip, '') <> ''
      and coalesce(s.zip, '') = coalesce(p.zip, '')
    )
)
update public.shops s
set partner_id = c.partner_id
from candidates c
where s.id = c.shop_id
  and s.partner_id is null
  and c.match_count = 1;

comment on column public.shops.partner_id is
  'Canonical host-shop relationship to partners. Portal authorization and apprenticeship placement reporting must use this relationship instead of name matching.';
