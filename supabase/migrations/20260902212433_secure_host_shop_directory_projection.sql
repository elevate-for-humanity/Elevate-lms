-- 20260902212433_secure_host_shop_directory_projection: record of the migration applied to production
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

-- Isolate the intentional public projection behind a least-privilege function
-- in a non-exposed schema. The public view remains SECURITY INVOKER and callers
-- never receive direct access to partners, profiles, shops, or partnerships.

create schema if not exists directory_private;
revoke all on schema directory_private from public;
grant usage on schema directory_private to anon, authenticated;

create or replace function directory_private.list_public_host_shops()
returns table (
  id uuid,
  public_slug text,
  display_name varchar,
  description text,
  logo_url text,
  flyer_url text,
  website_url text,
  website varchar(255),
  phone varchar(20),
  address_line1 varchar(255),
  address_line2 varchar(255),
  city varchar(100),
  state varchar(50),
  zip varchar(20),
  programs jsonb,
  featured boolean,
  display_order integer,
  public_profile_published_at timestamptz,
  media_gallery jsonb,
  video_url text,
  source_url text,
  google_maps_url text,
  media_verified_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    p.id,
    p.public_slug,
    coalesce(p.dba, p.shop_name::varchar, p.name)::varchar as display_name,
    p.description,
    p.logo_url,
    p.flyer_url,
    p.website_url,
    p.website,
    p.phone,
    p.address_line1,
    p.address_line2,
    p.city,
    p.state,
    p.zip,
    p.programs,
    p.featured,
    p.display_order,
    p.public_profile_published_at,
    p.media_gallery,
    p.video_url,
    p.source_url,
    p.google_maps_url,
    p.media_verified_at
  from public.partners p
  where p.approval_status = 'approved'
    and p.status = 'active'
    and p.is_active is not false
    and p.public_slug is not null
    and exists (
      select 1
      from public.host_shop_partnerships hp
      join public.shops s
        on s.id = hp.shop_id
       and s.partner_id = p.id
       and s.active = true
      where hp.partner_id = p.id
        and hp.status = 'active'
        and hp.portal_access_enabled = true
        and hp.directory_listing = true
    );
$$;

revoke all on function directory_private.list_public_host_shops() from public;
grant execute on function directory_private.list_public_host_shops()
  to anon, authenticated;

create or replace view public.public_host_shops
with (security_invoker = true)
as
select
  d.id,
  d.public_slug,
  d.display_name,
  d.description,
  d.logo_url,
  d.flyer_url,
  d.website_url,
  d.website::varchar(255) as website,
  d.phone::varchar(20) as phone,
  d.address_line1::varchar(255) as address_line1,
  d.address_line2::varchar(255) as address_line2,
  d.city::varchar(100) as city,
  d.state::varchar(50) as state,
  d.zip::varchar(20) as zip,
  d.programs,
  d.featured,
  d.display_order,
  d.public_profile_published_at,
  d.media_gallery,
  d.video_url,
  d.source_url,
  d.google_maps_url,
  d.media_verified_at
from directory_private.list_public_host_shops() d;

grant select on public.public_host_shops to anon, authenticated;

comment on function directory_private.list_public_host_shops() is
  'Least-privilege public Host Shop projection. Returns approved marketing fields only.';
comment on view public.public_host_shops is
  'Public SECURITY INVOKER facade over the locked Host Shop directory projection.';
